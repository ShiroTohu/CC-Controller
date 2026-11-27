FROM node:22-bookworm-slim

ENV ELECTRON_SKIP_BINARY_DOWNLOAD=1
WORKDIR /app/frontend
COPY frontend/package.json frontend/yarn.lock ./
RUN yarn install --frozen-lockfile --non-interactive

COPY frontend/ ./
COPY tests/frontend/ /app/tests/frontend/
EXPOSE 5173
CMD ["yarn", "dev:web", "--host", "0.0.0.0"]
