# The hub's backend. Render sets PORT.
FROM python:3.11-slim
RUN useradd -m -u 1000 hub
WORKDIR /app
COPY requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt
COPY hub hub
COPY mcp_servers mcp_servers
USER hub
ENV PYTHONUNBUFFERED=1 HUB_BEHIND_PROXY=1 HUB_ORIGINS=https://parami-kris.github.io,http://localhost:5173
EXPOSE 7860
CMD ["sh", "-c", "exec uvicorn hub.api:app --host 0.0.0.0 --port ${PORT:-7860}"]
