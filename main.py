from fastapi import FastAPI, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.staticfiles import StaticFiles
from fastapi.templating import Jinja2Templates

from api.auth_routes import router as auth_router
from api.onboarding_routes import router as onboard_router
from api.dashboard_routes import router as dashboard_router
from api.tracking_routes import router as tracking_router
from api.mobile_routes import router as mobile_router
from api.admin_routes import router as admin_router
from core.config import settings

app = FastAPI(title="AI Fitness Agent Blueprint")

cors_origins = [origin.strip() for origin in settings.MOBILE_CORS_ORIGINS.split(",") if origin.strip()]
cors_origins.append("https://my-fitness-agent-mobile.vercel.app")
cors_origins.extend(["http://localhost:5173", "http://127.0.0.1:5173"])
cors_origins = list(dict.fromkeys(cors_origins))
if cors_origins:
    app.add_middleware(
        CORSMiddleware,
        allow_origins=cors_origins,
        allow_credentials=False,
        allow_methods=["GET", "POST", "PUT", "DELETE"],
        allow_headers=["Authorization", "Content-Type"],
    )

app.mount("/static", StaticFiles(directory="static"), name="static")
templates = Jinja2Templates(directory="templates")

app.include_router(auth_router)
app.include_router(onboard_router)
app.include_router(dashboard_router)
app.include_router(tracking_router)
app.include_router(mobile_router)
app.include_router(admin_router)

@app.get("/")
async def root(request: Request):
    return templates.TemplateResponse(name="login.html", request=request, context={})

if __name__ == "__main__":
    import uvicorn
    uvicorn.run("main:app", host="127.0.0.1", port=8000, reload=True)