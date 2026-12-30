FROM node:24-alpine

RUN apk add --no-cache tzdata

WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev

COPY serve.js data-usage.html collect.js collect_tasmota_usage.sh energy-store.js import-history.js meter.js time-range.js ./
EXPOSE 8080
CMD ["node", "serve.js"]
