# Margin helper: PowerPoint → PDF conversion (LibreOffice) and nightly backups.
FROM python:3.12-slim
ENV DEBIAN_FRONTEND=noninteractive PYTHONUNBUFFERED=1
RUN apt-get update \
 && apt-get install -y --no-install-recommends libreoffice-impress libreoffice-writer fonts-dejavu fonts-liberation fonts-crosextra-carlito fonts-crosextra-caladea \
 && rm -rf /var/lib/apt/lists/*
RUN useradd -m -u 1000 helper && mkdir -p /backups && chown helper /backups
WORKDIR /app
COPY server.py backup.py restore.py ./
USER helper
EXPOSE 8000
CMD ["python", "server.py"]
