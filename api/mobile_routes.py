from datetime import datetime, timedelta
import json
import logging
from uuid import uuid4

import requests
from fastapi import APIRouter, Depends, Header, HTTPException
from fastapi.responses import StreamingResponse
from firebase_admin import auth as firebase_auth
from pydantic import BaseModel, Field

from core.config import settings
from schemas.chat import ChatRequest
from services.ai_service import (
    analyze_consistency_review,
    analyze_progress_report,
    analyze_user_fitness,
    analyze_weekly_report,
    estimate_food_calories,
    generate_craving_support,
    recommend_next_meal,
    stream_athlete_buddy_chat,
    stream_fitness_chat,
)
from services.prediction_service import merge_reanalysis_predictions
from services.tracking_service import (
    add_meal_log,
    get_daily_log,
    get_logs_in_range,
    get_weight_range_stats,
    save_daily_checkin,
    update_daily_log_raw,
)
from services.user_service import (
    get_recent_reanalysis_history,
    get_reanalysis_history,
    get_user,
    log_reanalysis_history,
    save_user,
)

router = APIRouter(prefix="/api/mobile", tags=["Mobile API"])
logger = logging.getLogger(__name__)


class Credentials(BaseModel):
    email: str = Field(min_length=3, max_length=254)
    password: str = Field(min_length=6, max_length=128)


class OnboardingPayload(BaseModel):
    email: str
    age: int = Field(gt=0, le=120)
    sex: str
    height: float = Field(gt=0, le=300)
    weight: float = Field(gt=0, le=700)
    target_weight: float = Field(gt=0, le=700)
    activity_level: str
    context: str = ""
    timeline: str


class CheckinPayload(BaseModel):
    date: str
    weight: float = Field(gt=0, le=700)
    steps: int = Field(default=0, ge=0)
    exercise_minutes: int = Field(default=0, ge=0)
    activity_description: str = ""
    went_to_gym: bool = False


class MealPayload(BaseModel):
    date: str
    meal_type: str
    food_description: str = Field(min_length=1, max_length=1000)


class TargetPayload(BaseModel):
    target_calories: int = Field(gt=0, le=10000)


class MealEditPayload(BaseModel):
    input_text: str = Field(min_length=1, max_length=1000)
    calories: int = Field(ge=0, le=10000)


class GoalPayload(BaseModel):
    email: str | None = None
    age: int = Field(gt=0, le=120)
    sex: str
    height: float = Field(gt=0, le=300)
    weight: float = Field(gt=0, le=700)
    target_weight: float = Field(gt=0, le=700)
    activity_level: str
    context: str = ""
    timeline: str


class JourneyPayload(BaseModel):
    start_date: str


class RecommendationPayload(BaseModel):
    date: str
    fridge_items: str = Field(default="", max_length=1000)


class CravingPayload(BaseModel):
    note: str = Field(default="", max_length=500)


def authenticated_uid(authorization: str | None = Header(default=None)) -> str:
    if not authorization or not authorization.startswith("Bearer "):
        raise HTTPException(status_code=401, detail="A valid bearer token is required.")
    try:
        claims = firebase_auth.verify_id_token(authorization.removeprefix("Bearer "), check_revoked=True)
        return claims["uid"]
    except Exception:
        raise HTTPException(status_code=401, detail="Your session is invalid or expired.")


def _issue_id_token(email: str, password: str) -> dict:
    if not settings.FIREBASE_WEB_API_KEY:
        raise HTTPException(status_code=503, detail="Mobile sign-in is not configured.")
    try:
        response = requests.post(
            "https://identitytoolkit.googleapis.com/v1/accounts:signInWithPassword",
            params={"key": settings.FIREBASE_WEB_API_KEY},
            json={"email": email, "password": password, "returnSecureToken": True},
            timeout=15,
        )
        result = response.json()
    except requests.RequestException as exc:
        raise HTTPException(status_code=503, detail="Authentication service is temporarily unavailable.") from exc
    except ValueError as exc:
        raise HTTPException(status_code=502, detail="Authentication service returned an invalid response.") from exc
    if response.status_code != 200:
        message = result.get("error", {}).get("message", "Email or password is incorrect.")
        raise HTTPException(status_code=401, detail=message)
    return result


@router.post("/auth/register")
def register(payload: Credentials):
    try:
        user = firebase_auth.create_user(email=payload.email, password=payload.password)
    except Exception as exc:
        raise HTTPException(status_code=400, detail="Could not create account. Check the email and try again.") from exc
    try:
        token_data = _issue_id_token(payload.email, payload.password)
    except HTTPException as exc:
        try:
            firebase_auth.delete_user(user.uid)
        except Exception:
            pass
        raise exc
    return {"uid": user.uid, "email": payload.email, "id_token": token_data["idToken"]}


@router.post("/auth/login")
def login(payload: Credentials):
    token_data = _issue_id_token(payload.email, payload.password)
    try:
        user = get_user(token_data["localId"])
    except Exception:
        user = None
    return {
        "uid": token_data["localId"],
        "email": token_data["email"],
        "id_token": token_data["idToken"],
        "user": user,
    }


@router.get("/dashboard")
def dashboard(date: str, uid: str = Depends(authenticated_uid)):
    try:
        datetime.strptime(date, "%Y-%m-%d")
    except ValueError as exc:
        raise HTTPException(status_code=422, detail="Date must use YYYY-MM-DD format.") from exc
    try:
        user = get_user(uid)
    except Exception:
        raise HTTPException(status_code=503, detail="Profile storage is temporarily unavailable.")
    if not user:
        return {"onboarding_required": True, "date": date, "user": None, "daily_log": {}}
    log = get_daily_log(uid, date) or {}
    meals = log.get("logs", [])
    log.setdefault("weight", user.get("current_weight", user.get("weight", 0)))
    log.setdefault("steps", 0)
    log.setdefault("exercise_minutes", 0)
    log.setdefault("activity_description", "")
    log.setdefault("went_to_gym", False)
    log.setdefault("total_consumed", 0)
    log.setdefault("logs", [])
    log["total_protein"] = sum(item.get("protein", 0) for item in meals)
    log["total_fiber"] = sum(item.get("fiber", 0) for item in meals)
    log["total_carbs"] = sum(item.get("carbs", 0) for item in meals)
    log["balance"] = max(0, user.get("target_calories", 0) - log["total_consumed"])
    log["planned_deficit"] = user.get("daily_deficit", 0) or 0
    log["actual_deficit"] = (user.get("maintenance_calories", 0) or 0) - log["total_consumed"]
    journey_status = {}
    start_date = user.get("journey_start_date")
    if start_date:
        try:
            elapsed = (datetime.strptime(date, "%Y-%m-%d") - datetime.strptime(start_date, "%Y-%m-%d")).days + 1
            journey_status = {
                "day_number": elapsed if elapsed > 0 else "Before Start",
                "week_number": ((elapsed - 1) // 7 + 1) if elapsed > 0 else 0,
            }
        except ValueError:
            pass
    return {
        "onboarding_required": False,
        "user": user,
        "date": date,
        "daily_log": log,
        "journey_status": journey_status,
        "weight_stats": get_weight_range_stats(uid),
    }


@router.post("/onboarding")
def onboard(payload: OnboardingPayload, uid: str = Depends(authenticated_uid)):
    profile = {**payload.model_dump(), "journey_start_date": datetime.today().strftime("%Y-%m-%d")}
    profile.update({
        "starting_weight": payload.weight,
        "current_weight": payload.weight,
    })
    analysis = analyze_user_fitness(profile)
    profile.update({
        "maintenance_calories": analysis.get("maintenance_calories"),
        "target_calories": analysis.get("target_calories"),
        "daily_deficit": analysis.get("daily_deficit"),
        "insights_summary": analysis.get("insights_summary"),
        "weight_predictions": analysis.get("weight_predictions", []),
    })
    save_user(uid, profile)
    return {"user": profile}


@router.post("/checkin")
def checkin(payload: CheckinPayload, uid: str = Depends(authenticated_uid)):
    if not get_user(uid):
        raise HTTPException(status_code=404, detail="Complete onboarding before tracking your progress.")
    save_daily_checkin(uid, payload.date, payload.model_dump())
    return {"daily_log": get_daily_log(uid, payload.date)}


@router.put("/daily-log/{date}/meals/{index}")
def edit_meal(date: str, index: int, payload: MealEditPayload, uid: str = Depends(authenticated_uid)):
    log = get_daily_log(uid, date)
    if not log:
        raise HTTPException(status_code=404, detail="Daily log not found.")
    meals = log.get("logs", [])
    if index < 0 or index >= len(meals):
        raise HTTPException(status_code=404, detail="Meal not found.")
    meals[index]["input_text"] = payload.input_text
    meals[index]["calories"] = payload.calories
    totals = _meal_totals(meals)
    update_daily_log_raw(uid, date, {"logs": meals, **totals})
    return {"daily_log": get_daily_log(uid, date)}


@router.delete("/daily-log/{date}/meals/{index}")
def delete_meal(date: str, index: int, uid: str = Depends(authenticated_uid)):
    log = get_daily_log(uid, date)
    if not log:
        raise HTTPException(status_code=404, detail="Daily log not found.")
    meals = log.get("logs", [])
    if index < 0 or index >= len(meals):
        raise HTTPException(status_code=404, detail="Meal not found.")
    meals.pop(index)
    totals = _meal_totals(meals)
    update_daily_log_raw(uid, date, {"logs": meals, **totals})
    return {"daily_log": get_daily_log(uid, date)}


def _meal_totals(meals: list[dict]) -> dict:
    return {
        "total_consumed": sum(item.get("calories", 0) for item in meals),
        "total_protein": sum(item.get("protein", 0) for item in meals),
        "total_fiber": sum(item.get("fiber", 0) for item in meals),
        "total_carbs": sum(item.get("carbs", 0) for item in meals),
    }


@router.put("/target-calories")
def update_target(payload: TargetPayload, uid: str = Depends(authenticated_uid)):
    if not get_user(uid):
        raise HTTPException(status_code=404, detail="User profile not found.")
    save_user(uid, {"target_calories": payload.target_calories})
    return {"target_calories": payload.target_calories}


@router.get("/trends")
def trends(
    start_date: str,
    end_date: str,
    uid: str = Depends(authenticated_uid),
):
    try:
        start = datetime.strptime(start_date, "%Y-%m-%d")
        end = datetime.strptime(end_date, "%Y-%m-%d")
    except ValueError as exc:
        raise HTTPException(status_code=422, detail="Dates must use YYYY-MM-DD format.") from exc
    if end < start:
        start, end = end, start
    days = (end - start).days + 1
    if days > 366:
        raise HTTPException(status_code=422, detail="Select a range of 366 days or fewer.")
    logs = get_logs_in_range(uid, start.strftime("%Y-%m-%d"), end.strftime("%Y-%m-%d"))
    by_date = {row.get("date"): row for row in logs}
    series = []
    for offset in range(days):
        date = (start + timedelta(days=offset)).strftime("%Y-%m-%d")
        row = by_date.get(date, {})
        series.append({
            "date": date,
            "weight": row.get("weight"),
            "calories": row.get("total_consumed", 0),
            "steps": row.get("steps", 0),
            "exercise_minutes": row.get("exercise_minutes", 0),
            "went_to_gym": bool(row.get("went_to_gym", False)),
        })
    return {
        "start_date": start.strftime("%Y-%m-%d"),
        "end_date": end.strftime("%Y-%m-%d"),
        "target_calories": (get_user(uid) or {}).get("target_calories", 0),
        "series": series,
        "gym_dates": [row["date"] for row in series if row["went_to_gym"]],
    }


@router.get("/weekly-report")
def weekly_report(start_date: str, end_date: str, uid: str = Depends(authenticated_uid)):
    user = get_user(uid)
    if not user:
        raise HTTPException(status_code=404, detail="User profile not found.")
    try:
        start = datetime.strptime(start_date, "%Y-%m-%d")
        end = datetime.strptime(end_date, "%Y-%m-%d")
    except ValueError as exc:
        raise HTTPException(status_code=422, detail="Dates must use YYYY-MM-DD format.") from exc
    if end < start:
        start, end = end, start
    day_count = (end - start).days + 1
    if day_count > 90:
        raise HTTPException(status_code=422, detail="Reports are limited to 90 days.")
    logs = get_logs_in_range(uid, start.strftime("%Y-%m-%d"), end.strftime("%Y-%m-%d"))
    by_date = {row.get("date"): row for row in logs}
    daily = []
    for offset in range(day_count):
        day = (start + timedelta(days=offset)).strftime("%Y-%m-%d")
        row = by_date.get(day, {})
        meal_logs = row.get("logs", [])
        daily.append({
            "date": day,
            "total_consumed": row.get("total_consumed", 0),
            "logs_count": len(meal_logs),
            "weight": row.get("weight"),
            "total_protein": sum(item.get("protein", 0) for item in meal_logs),
            "steps": row.get("steps", 0),
        })
    total_consumed = sum(row["total_consumed"] for row in daily)
    target = user.get("target_calories", 0) or 0
    total_target = target * day_count
    deficit = total_target - total_consumed
    estimated_loss = round(deficit / 7700, 2)
    stats = get_weight_range_stats(uid)
    try:
        analysis = analyze_weekly_report(
            daily_summaries=daily,
            target_daily=target,
            total_consumed=total_consumed,
            estimated_weight_loss=estimated_loss,
            user_data=user,
            weight_stats=stats,
        )
    except Exception:
        analysis = {"status_summary": "Report unavailable", "coach_verdict": "Your saved numbers are shown below; AI analysis is temporarily unavailable.", "detailed_insights": ""}
    return {
        "start_date": start.strftime("%Y-%m-%d"),
        "end_date": end.strftime("%Y-%m-%d"),
        "daily_summaries": daily,
        "ai_analysis": analysis,
        "totals": {"total_consumed": total_consumed, "total_target": total_target, "net_deficit": deficit, "estimated_weight_loss": estimated_loss},
    }


@router.get("/progress-review")
def progress_review(date: str, uid: str = Depends(authenticated_uid)):
    user = get_user(uid)
    if not user:
        raise HTTPException(status_code=404, detail="User profile not found.")
    log = get_daily_log(uid, date) or {}
    log.setdefault("total_consumed", 0)
    log.setdefault("weight", user.get("current_weight", user.get("weight", 0)))
    log.setdefault("activity_description", "")
    log.setdefault("steps", 0)
    log.setdefault("exercise_minutes", 0)
    log.setdefault("logs", [])
    try:
        report = analyze_progress_report(user_data=user, daily_log=log, selected_date=date)
    except Exception as exc:
        raise HTTPException(status_code=503, detail="AI progress review is temporarily unavailable.") from exc
    return report


@router.get("/consistency-review")
def consistency_review(uid: str = Depends(authenticated_uid)):
    user = get_user(uid)
    if not user:
        raise HTTPException(status_code=404, detail="User profile not found.")
    end = datetime.today()
    start = end - timedelta(days=6)
    logs = get_logs_in_range(uid, start.strftime("%Y-%m-%d"), end.strftime("%Y-%m-%d"))
    summaries = [{"date": row.get("date"), "total_consumed": row.get("total_consumed", 0), "logs_count": len(row.get("logs", []))} for row in logs]
    try:
        review = analyze_consistency_review(user_data=user, recent_summaries=summaries)
    except Exception as exc:
        raise HTTPException(status_code=503, detail="AI consistency review is temporarily unavailable.") from exc
    return review


@router.post("/reanalysis")
def reanalyze(payload: GoalPayload, uid: str = Depends(authenticated_uid)):
    existing = get_user(uid)
    if not existing:
        raise HTTPException(status_code=404, detail="Complete onboarding before changing your plan.")
    analysis_profile = {**existing, **payload.model_dump(), "uid": uid}
    try:
        analysis = analyze_user_fitness(analysis_profile)
    except Exception as exc:
        raise HTTPException(status_code=503, detail="AI goal analysis is temporarily unavailable.") from exc
    new_predictions = analysis.get("weight_predictions", [])
    predictions = merge_reanalysis_predictions(existing.get("weight_predictions", []), new_predictions)
    current_weight = payload.weight
    update = {
        **{key: value for key, value in payload.model_dump().items() if key != "email"},
        "current_weight": current_weight,
        "starting_weight": existing.get("starting_weight", existing.get("weight", current_weight)),
        "maintenance_calories": analysis.get("maintenance_calories"),
        "target_calories": analysis.get("target_calories"),
        "daily_deficit": analysis.get("daily_deficit"),
        "insights_summary": analysis.get("insights_summary"),
        "weight_predictions": predictions,
        "last_reanalysis_at": datetime.now().strftime("%Y-%m-%d %H:%M:%S"),
        "reanalyze_insights": analysis,
    }
    save_user(uid, update)
    log_reanalysis_history(uid, {
        "timestamp": update["last_reanalysis_at"],
        "current_weight": current_weight,
        "input": payload.model_dump(),
        "ai_insights": analysis,
    })
    return {"user": {**existing, **update}, "analysis": analysis}


@router.get("/reanalysis-history")
def reanalysis_history(uid: str = Depends(authenticated_uid)):
    return {"history": get_reanalysis_history(uid)}


@router.post("/journey/start")
def start_journey(payload: JourneyPayload, uid: str = Depends(authenticated_uid)):
    try:
        start = datetime.strptime(payload.start_date, "%Y-%m-%d")
    except ValueError as exc:
        raise HTTPException(status_code=422, detail="Date must use YYYY-MM-DD format.") from exc
    user = get_user(uid)
    if not user:
        raise HTTPException(status_code=404, detail="User profile not found.")
    update = {"journey_start_date": payload.start_date}
    if not user.get("starting_weight"):
        update["starting_weight"] = user.get("weight", user.get("current_weight"))
    predictions = user.get("weight_predictions", [])
    for point in predictions:
        try:
            point_date = start + timedelta(days=int(point.get("week", 0)) * 7)
            point["date"] = point_date.strftime("%Y-%m-%d")
        except (TypeError, ValueError):
            continue
    if predictions:
        update["weight_predictions"] = predictions
    save_user(uid, update)
    return {"journey_start_date": payload.start_date}


@router.post("/fitness-chat")
def fitness_chat(payload: ChatRequest, uid: str = Depends(authenticated_uid)):
    if payload.uid != uid:
        raise HTTPException(status_code=403, detail="Chat user does not match the authenticated account.")
    messages = [message.model_dump() for message in payload.messages]
    if any(item["role"] == "user" and len(item["content"]) > 1500 for item in messages):
        raise HTTPException(status_code=422, detail="User messages must be 1,500 characters or fewer.")
    if not messages or messages[-1]["role"] != "user" or messages[0]["role"] != "user":
        raise HTTPException(status_code=400, detail="Chat must start and end with a user message.")
    if any(left["role"] == right["role"] for left, right in zip(messages, messages[1:])):
        raise HTTPException(status_code=400, detail="Chat messages must alternate between user and coach.")
    user = get_user(uid)
    if not user:
        raise HTTPException(status_code=404, detail="User profile not found.")
    end = datetime.today()
    start_date = (end - timedelta(days=6)).strftime("%Y-%m-%d")
    recent = get_logs_in_range(uid, start_date, end.strftime("%Y-%m-%d"))
    recent.sort(key=lambda row: row.get("date", ""), reverse=True)
    try:
        reply = "".join(stream_fitness_chat(user, get_recent_reanalysis_history(uid), recent, messages))
    except Exception as exc:
        raise HTTPException(status_code=503, detail="Fitness Coach is temporarily unavailable.") from exc
    return {"reply": reply}


@router.post("/fitness-chat/stream")
def fitness_chat_stream(payload: ChatRequest, uid: str = Depends(authenticated_uid)):
    request_id = str(uuid4())
    if payload.uid != uid:
        raise HTTPException(status_code=403, detail="Chat user does not match the authenticated account.")
    messages = [message.model_dump() for message in payload.messages]
    if any(item["role"] == "user" and len(item["content"]) > 1500 for item in messages):
        raise HTTPException(status_code=422, detail="User messages must be 1,500 characters or fewer.")
    if messages[-1]["role"] != "user" or messages[0]["role"] != "user":
        raise HTTPException(status_code=400, detail="Chat must start and end with a user message.")
    if any(left["role"] == right["role"] for left, right in zip(messages, messages[1:])):
        raise HTTPException(status_code=400, detail="Chat messages must alternate between user and coach.")
    try:
        user = get_user(uid)
        if not user:
            raise HTTPException(status_code=404, detail="User profile not found.")
        now = datetime.today()
        recent = get_logs_in_range(uid, (now - timedelta(days=6)).strftime("%Y-%m-%d"), now.strftime("%Y-%m-%d"))
        recent.sort(key=lambda row: row.get("date", ""), reverse=True)
        history = get_recent_reanalysis_history(uid)
    except HTTPException:
        raise
    except Exception as exc:
        logger.exception("Fitness coach request preparation failed")
        raise HTTPException(status_code=503, detail="Fitness Coach context is temporarily unavailable.") from exc

    def event_stream():
        try:
            for text in stream_fitness_chat(user, history, recent, messages, request_id=request_id):
                yield f"data: {json.dumps({'text': text}, ensure_ascii=False)}\n\n"
            yield "event: done\ndata: {}\n\n"
        except Exception as exc:
            error_code = "FITNESS_COACH_INTERRUPTED" if "FITNESS_COACH_INTERRUPTED" in str(exc) else "FITNESS_COACH_UNAVAILABLE"
            logger.exception(
                "Fitness coach SSE stream failed request_id=%s code=%s error_type=%s",
                request_id,
                error_code,
                type(exc).__name__,
            )
            yield (
                "event: error\n"
                f"data: {json.dumps({'code': error_code, 'message': str(exc), 'request_id': request_id})}\n\n"
            )

    return StreamingResponse(
        event_stream(),
        media_type="text/event-stream",
        headers={
            "Cache-Control": "no-cache, no-transform",
            "X-Accel-Buffering": "no",
            "X-Request-ID": request_id,
        },
    )


@router.post("/meal-recommendation")
def mobile_meal_recommendation(payload: RecommendationPayload, uid: str = Depends(authenticated_uid)):
    user = get_user(uid)
    if not user:
        raise HTTPException(status_code=404, detail="User profile not found.")
    if "suman" not in user.get("email", "").lower():
        raise HTTPException(status_code=403, detail="Meal recommendation is not enabled for this account.")
    log = get_daily_log(uid, payload.date) or {}
    meals = log.get("logs", [])
    totals = _meal_totals(meals)
    remaining = max(0, (user.get("target_calories", 0) or 0) - totals["total_consumed"])
    try:
        recommendation = recommend_next_meal(
            user_data=user,
            daily_log={**totals, "logs": meals},
            remaining_calories=remaining,
            fridge_items=payload.fridge_items,
            equipment="pan, air fryer, 5L pressure cooker, boiler, grinder",
        )
    except Exception as exc:
        raise HTTPException(status_code=503, detail="Meal recommendations are temporarily unavailable.") from exc
    return {"recommendation": recommendation, "remaining_calories": remaining, "selected_date": payload.date}


@router.post("/craving-support")
def mobile_craving_support(payload: CravingPayload, uid: str = Depends(authenticated_uid)):
    user = get_user(uid)
    if not user:
        raise HTTPException(status_code=404, detail="User profile not found.")
    if "suman" not in user.get("email", "").lower():
        raise HTTPException(status_code=403, detail="Craving support is not enabled for this account.")
    now = datetime.now()
    quit_at = datetime.strptime("2026-11-26 10:31:39", "%Y-%m-%d %H:%M:%S")
    elapsed = max(0, int((now - quit_at).total_seconds()))
    recent = get_logs_in_range(uid, (now - timedelta(days=6)).strftime("%Y-%m-%d"), now.strftime("%Y-%m-%d"))
    recent.sort(key=lambda row: row.get("date", ""))
    try:
        support = generate_craving_support(
            user_data=user,
            weekly_progress=recent,
            smoke_free_days=elapsed // 86400,
            smoke_free_hours=elapsed // 3600,
            money_saved=int((elapsed / 86400) * 12 * 20),
            next_10_days_savings=10 * 12 * 20,
            craving_note=payload.note,
        )
    except Exception as exc:
        raise HTTPException(status_code=503, detail="Craving support is temporarily unavailable.") from exc
    return support


@router.post("/athlete-buddy")
def mobile_athlete_buddy(payload: ChatRequest, uid: str = Depends(authenticated_uid)):
    if payload.uid != uid:
        raise HTTPException(status_code=403, detail="Chat user does not match the authenticated account.")
    user = get_user(uid)
    if not user or "suman" not in user.get("email", "").lower():
        raise HTTPException(status_code=403, detail="Athlete Buddy is not enabled for this account.")
    messages = [message.model_dump() for message in payload.messages]
    if not messages or messages[-1]["role"] != "user" or messages[0]["role"] != "user":
        raise HTTPException(status_code=400, detail="Chat must start and end with a user message.")
    if any(left["role"] == right["role"] for left, right in zip(messages, messages[1:])):
        raise HTTPException(status_code=400, detail="Chat messages must alternate between user and coach.")
    now = datetime.now()
    recent = get_logs_in_range(uid, (now - timedelta(days=6)).strftime("%Y-%m-%d"), now.strftime("%Y-%m-%d"))
    recent.sort(key=lambda row: row.get("date", ""), reverse=True)
    quit_at = datetime(2026, 11, 26, 10, 31, 39)
    seconds = max(0, int((now - quit_at).total_seconds()))
    try:
        reply = "".join(stream_athlete_buddy_chat(user, get_recent_reanalysis_history(uid), recent, messages, seconds))
    except Exception as exc:
        raise HTTPException(status_code=503, detail="Athlete Buddy is temporarily unavailable.") from exc
    return {"reply": reply}


@router.post("/meals")
def log_meal(payload: MealPayload, uid: str = Depends(authenticated_uid)):
    if not get_user(uid):
        raise HTTPException(status_code=404, detail="Complete onboarding before logging meals.")
    try:
        estimate = estimate_food_calories(payload.food_description)
    except Exception as exc:
        raise HTTPException(status_code=503, detail="Meal estimation is temporarily unavailable.") from exc
    entry = {
        "timestamp": datetime.now().strftime("%H:%M"),
        "meal_type": payload.meal_type,
        "input_text": payload.food_description,
        "breakdown": estimate["itemized_breakdown"],
        "calories": estimate["estimated_calories"],
        "protein": estimate.get("protein", 0),
        "fiber": estimate.get("fiber", 0),
        "carbs": estimate.get("carbs", 0),
    }
    add_meal_log(uid, payload.date, estimate, entry)
    return {"meal": entry, "daily_log": get_daily_log(uid, payload.date)}
