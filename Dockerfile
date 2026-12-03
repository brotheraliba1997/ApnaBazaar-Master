# Marketplace in one container. Data (database + uploads) lives in /data: mount a volume there so it survives restarts.
FROM node:24-alpine
WORKDIR /app
COPY package.json ./
COPY server ./server
COPY public ./public
COPY samples ./samples
ENV NODE_ENV=production PORT=3000 MP_DATA_DIR=/data
VOLUME /data
EXPOSE 3000
CMD ["node", "server/server.js"]
