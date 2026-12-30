# RestroFlow Backend

Express + TypeScript backend for RestroFlow restaurant management system.

## Technology Stack

- **Runtime**: Node.js 20.19+ or 22.12+
- **Framework**: Express 4.21+
- **Language**: TypeScript 5.8+
- **Database**: PostgreSQL with Prisma ORM
- **Security**: Helmet, CORS
- **Development**: tsx (TypeScript execution)

## Project Structure

```
backend/
├── prisma/
│   └── schema.prisma       # Database schema
├── src/
│   ├── config/
│   │   ├── database.ts     # Prisma client singleton
│   │   └── env.ts          # Environment validation
│   ├── middleware/
│   │   └── errorHandler.ts # Error handling middleware
│   ├── routes/
│   │   └── health.routes.ts # Health check endpoint
│   ├── app.ts              # Express application setup
│   └── server.ts           # Server entry point
├── .env.example            # Environment template
├── package.json
└── tsconfig.json
```

## Setup

### Prerequisites

1. Install Node.js 20.19+ or 22.12+
2. Install PostgreSQL 14+ and create a database

### Installation

```sh
# Install dependencies
npm install

# Copy environment template
cp .env.example .env

# Edit .env with your database credentials
# DATABASE_URL="postgresql://username:password@localhost:5432/restroflow?schema=public"

# Generate Prisma client
npm run db:generate

# Push schema to database
npm run db:push
```

## Available Scripts

### Development
```sh
npm run dev          # Start development server with hot-reload
npm run typecheck    # Type-check without compilation
```

### Database
```sh
npm run db:generate  # Generate Prisma Client
npm run db:push      # Push schema to database (no migration files)
npm run db:migrate   # Create and run migrations
npm run db:studio    # Open Prisma Studio GUI
```

### Production
```sh
npm run build        # Compile TypeScript to JavaScript
npm run start        # Run compiled production build
```

## API Endpoints

### Health Check
```
GET /api/health
```

Returns server and database health status.

**Response (200 OK):**
```json
{
  "success": true,
  "timestamp": "2024-01-15T10:30:00.000Z",
  "uptime": 125.5,
  "environment": "development",
  "database": {
    "status": "connected",
    "latency": 12
  }
}
```

**Response (503 Service Unavailable):**
```json
{
  "success": false,
  "timestamp": "2024-01-15T10:30:00.000Z",
  "uptime": 125.5,
  "environment": "development",
  "database": {
    "status": "disconnected"
  }
}
```

## Environment Variables

| Variable | Required | Default | Description |
|----------|----------|---------|-------------|
| `NODE_ENV` | No | `development` | Environment mode |
| `PORT` | No | `5000` | Server port |
| `DATABASE_URL` | Yes | - | PostgreSQL connection string |
| `FRONTEND_URL` | No | `http://localhost:5173` | Frontend origin for CORS |

## Development Notes

- The backend runs on port 5000 by default
- Hot-reload is enabled in development mode
- Request logging is active in development
- Prisma logs queries in development mode
- CORS is configured to allow the frontend URL

## Database

The current schema includes a placeholder model. Actual database models will be added in Milestone 11.

To reset the database:
```sh
# Drop and recreate (destructive)
npm run db:push -- --force-reset
```

## Production Deployment

1. Set `NODE_ENV=production`
2. Configure production `DATABASE_URL`
3. Run migrations: `npm run db:migrate`
4. Build the application: `npm run build`
5. Start the server: `npm run start`

## Security Features

- **Helmet**: Security headers enabled
- **CORS**: Restricted to configured frontend URL
- **Environment validation**: Required variables checked at startup
- **Error handling**: Production errors hide stack traces
- **Input parsing**: JSON and URL-encoded bodies with size limits

## Future Milestones

- Milestone 11: Database models and migrations
- Milestone 12: Authentication and JWT
- Milestone 13: Restaurant and menu APIs
- Milestone 14: Order management APIs
- Milestone 15: Payment integration
