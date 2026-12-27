FROM python:3.12.11-slim
ENV PYTHONDONTWRITEBYTECODE=1 PYTHONUNBUFFERED=1 HF_HUB_OFFLINE=1 HF_HUB_DISABLE_TELEMETRY=1 \
    DISCOVERY_BIND=0.0.0.0 DISCOVERY_PORT=8443 DISCOVERY_MODEL_DIR=/model \
    DISCOVERY_TOKEN_FILE=/run/secrets/token DISCOVERY_KEY_FILE=/run/secrets/key.pem DISCOVERY_CERT_FILE=/run/secrets/cert.pem
WORKDIR /service
COPY requirements.lock .
RUN pip install --no-cache-dir --only-binary=:all: --require-hashes -r requirements.lock
COPY encoder.py server.py model.json ./
USER 10001:10001
EXPOSE 8443
CMD ["python", "server.py"]
