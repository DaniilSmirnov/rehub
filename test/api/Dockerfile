FROM node:22-bookworm-slim

WORKDIR /opt/tests

# The suites call the API only: no browsers
ENV PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD=1
COPY package.json package-lock.json ./
RUN npm ci --no-audit --no-fund

COPY . .

RUN chown -R node:node /opt/tests
USER node

CMD ["npx", "playwright", "test"]
