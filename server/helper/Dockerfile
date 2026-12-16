# Margin helper: PowerPoint → PDF conversion (LibreOffice) and nightly backups.
FROM python:3.12-slim
ENV DEBIAN_FRONTEND=noninteractive PYTHONUNBUFFERED=1
RUN apt-get update \
 && apt-get install -y --no-install-recommends libreoffice-impress libreoffice-writer fonts-dejavu fonts-liberation fonts-crosextra-carlito fonts-crosextra-caladea \
 && rm -rf /var/lib/apt/lists/*
RUN mkdir -p /backups /site /files /relay
WORKDIR /app
COPY server.py backup.py restore.py blobs.py relay.py ./
USER 99:100
EXPOSE 8000
CMD ["python", "server.py"]
