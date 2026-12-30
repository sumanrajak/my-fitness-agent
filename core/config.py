import os
from pydantic_settings import BaseSettings

class Settings(BaseSettings):
    GEMINI_API_KEY: str = ""
    FITNESS_COACH_MODEL: str = "gemini-3.5-flash"
    FIREBASE_WEB_API_KEY: str = ""
    FIREBASE_CREDENTIALS_PATH: str = "config/serviceAccountKey.json"
    MOBILE_CORS_ORIGINS: str = (
        "http://localhost:8081,http://localhost:8082,"
        "http://127.0.0.1:8081,http://127.0.0.1:8082,"
        "https://my-fitness-agent-mobile.vercel.app"
    )

    class Config:
        env_file = os.path.join(os.path.dirname(os.path.dirname(__file__)), ".env")
        env_file_encoding = 'utf-8'

settings = Settings()
