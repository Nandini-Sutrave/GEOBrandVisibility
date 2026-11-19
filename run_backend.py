import os
import sys

# Ensure VisibilityAgent/backend is in sys.path
agent2_backend = os.path.join(os.path.dirname(os.path.abspath(__file__)), "VisibilityAgent", "backend")
if agent2_backend not in sys.path:
    sys.path.insert(0, agent2_backend)

import uvicorn
from config import settings

if __name__ == "__main__":
    print(f"Starting SearchShift Agent 2 Backend from workspace root on http://{settings.BACKEND_HOST}:{settings.BACKEND_PORT}")
    uvicorn.run(
        "main:app",
        host=settings.BACKEND_HOST,
        port=settings.BACKEND_PORT,
        reload=True
    )
