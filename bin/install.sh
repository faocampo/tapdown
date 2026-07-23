#!/bin/sh
set -e

cd "$(dirname "$0")/.."

echo "Installing dependencies..."
npm install

if [ ! -f .env.local ]; then
  echo "Creating .env.local from .env.example..."
  cp .env.example .env.local
  echo "Edit .env.local to configure credentials before starting the service."
fi

echo "Generating Prisma client..."
npm run prisma:generate

echo "Install complete."
