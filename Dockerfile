FROM node:24-alpine
WORKDIR /app
ENV NODE_ENV=production INVENTARIO_HOST=0.0.0.0 INVENTARIO_DATA=/data
COPY --chown=node:node package.json ./
COPY --chown=node:node src ./src
COPY --chown=node:node public ./public
RUN mkdir -p /data && chown node:node /data
USER node
VOLUME ["/data"]
EXPOSE 8080
CMD ["node", "src/server.mjs"]
