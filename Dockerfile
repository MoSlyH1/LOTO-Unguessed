FROM node:20-alpine

WORKDIR /app

# Install backend dependencies first (better layer caching).
COPY backend/package.json ./backend/package.json
RUN cd backend && npm install --omit=dev

# App source.
COPY backend ./backend
COPY frontend ./frontend

ENV NODE_ENV=production
EXPOSE 3000

CMD ["node", "backend/server.js"]
