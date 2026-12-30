FROM node:24-alpine

RUN apk add --no-cache bash curl jq tzdata

WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev

COPY serve.js data-usage.html collect_tasmota_usage.sh ./
EXPOSE 8080
CMD ["node", "serve.js"]
