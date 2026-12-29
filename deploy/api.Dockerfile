# Built from the repository root: docker build -f deploy/api.Dockerfile .
FROM python:3.12-slim-bookworm
ENV PYTHONDONTWRITEBYTECODE=1 PYTHONUNBUFFERED=1 PYTHONPATH=/app
WORKDIR /app
# rasterio opens satellite images with this system library, which the slim image lacks.
RUN apt-get update && apt-get install -y --no-install-recommends libexpat1 && rm -rf /var/lib/apt/lists/*
COPY pyproject.toml ./
# Exactly the pinned runtime dependencies of the project, without its test tools.
RUN python -c "import tomllib; print('\n'.join(tomllib.load(open('pyproject.toml', 'rb'))['project']['dependencies']))" > /tmp/requirements.txt \
  && pip install --no-cache-dir --disable-pip-version-check --only-binary=:all: -r /tmp/requirements.txt
# Stop the build here if a system library is missing, not at the first satellite image.
RUN python -c "import rasterio.shutil"
COPY apps/__init__.py apps/__init__.py
COPY apps/api apps/api
COPY packages packages
RUN useradd --system --no-create-home agriscope
USER agriscope
EXPOSE 8000
# One process on purpose: the abuse limiter counts in memory (docs/security.md).
CMD ["uvicorn", "apps.api.agriscope_api.main:app", "--host", "0.0.0.0", "--port", "8000", "--no-access-log", "--no-proxy-headers"]
