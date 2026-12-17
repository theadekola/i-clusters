FROM node:24-alpine AS build
WORKDIR /app
COPY package*.json ./
RUN npm ci
COPY . .
ARG VITE_API_URL=""
ENV VITE_API_URL=$VITE_API_URL
RUN npm run build

# Stay on the nginx stable branch; patch releases and Alpine fixes still arrive on rebuild.
FROM nginx:1.30-alpine
RUN apk upgrade --no-cache
LABEL org.opencontainers.image.authors="The Adekola Team" org.opencontainers.image.vendor="The Adekola Team"
COPY --from=build /app/dist /usr/share/nginx/html
RUN chmod -R a+rX /usr/share/nginx/html
COPY nginx.conf /etc/nginx/conf.d/default.conf
EXPOSE 80
