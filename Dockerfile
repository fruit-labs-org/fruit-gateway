FROM node:24-bookworm-slim AS build
WORKDIR /src
COPY package.json package-lock.json ./
RUN npm ci
COPY . .
RUN npm run build

FROM node:24-bookworm-slim
COPY --from=build /src/dist /app/dist
COPY --from=build /src/LICENSE /src/THIRD-PARTY-NOTICES.txt /app/
RUN mkdir /data && chown node:node /data
USER node
ENV NODE_ENV=production FRUIT_GATEWAY_HOME=/data FRUIT_GATEWAY_HOST=0.0.0.0 FRUIT_GATEWAY_PORT=4747
VOLUME /data
EXPOSE 4747
HEALTHCHECK --interval=30s --timeout=4s CMD ["node", "-e", "fetch('http://127.0.0.1:4747/health').then(r=>process.exit(r.ok?0:1),()=>process.exit(1))"]
CMD ["node", "/app/dist/cli.js", "--no-open"]
