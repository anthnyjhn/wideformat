FROM node:22-alpine
WORKDIR /app
ENV NODE_ENV=production DB_PATH=/data/wideformat.db
COPY package*.json ./
RUN npm ci --omit=dev
COPY . .
RUN mkdir -p /data && chown node:node /data
VOLUME /data
EXPOSE 3000
USER node
ENV NODE_OPTIONS=--disable-warning=ExperimentalWarning
CMD ["node", "server.js"]
