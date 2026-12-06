from datetime import datetime

import requests
from fastapi import APIRouter, Depends, Header, HTTPException
from firebase_admin import auth as firebase_auth
from pydantic import BaseModel, Field

from core.config import settings
from services.ai_service import analyze_user_fitness, estimate_food_calories
from services.tracking_service import add_meal_log, get_daily_log, save_daily_checkin
from services.user_service import get_user, save_user

router = APIRouter(prefix="/api/mobile", tags=["Mobile API"])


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
        user = get_user(uid)
    except Exception:
        raise HTTPException(status_code=503, detail="Profile storage is temporarily unavailable.")
    if not user:
        return {"onboarding_required": True, "date": date, "user": None, "daily_log": {}}
    log = get_daily_log(uid, date) or {}
    return {
        "onboarding_required": False,
        "user": user,
        "date": date,
        "daily_log": {
            "weight": user.get("current_weight", user.get("weight", 0)),
            "steps": 0,
            "exercise_minutes": 0,
            "total_consumed": 0,
            "logs": [],
            **log,
        },
    }


@router.post("/onboarding")
def onboard(payload: OnboardingPayload, uid: str = Depends(authenticated_uid)):
    profile = {**payload.model_dump()}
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
