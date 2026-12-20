FROM node:22-slim

WORKDIR /app

COPY package*.json ./
RUN npm install

COPY . .

ENV NITRO_PRESET=node_server
RUN npm run build

ENV NODE_ENV=production
ENV PORT=8080
ENV HOST=0.0.0.0
ENV NITRO_HOST=0.0.0.0

EXPOSE 8080
CMD ["node", ".output/server/index.mjs"]
