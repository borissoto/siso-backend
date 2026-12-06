<p align="center">
  <a href="http://nestjs.com/" target="blank"><img src="https://nestjs.com/img/logo-small.svg" width="120" alt="Nest Logo" /></a>
</p>

[circleci-image]: https://img.shields.io/circleci/build/github/nestjs/nest/master?token=abc123def456
[circleci-url]: https://circleci.com/gh/nestjs/nest

  <p align="center">A progressive <a href="http://nodejs.org" target="_blank">Node.js</a> framework for building efficient and scalable server-side applications.</p>
    <p align="center">
<a href="https://www.npmjs.com/~nestjscore" target="_blank"><img src="https://img.shields.io/npm/v/@nestjs/core.svg" alt="NPM Version" /></a>
<a href="https://www.npmjs.com/~nestjscore" target="_blank"><img src="https://img.shields.io/npm/l/@nestjs/core.svg" alt="Package License" /></a>
<a href="https://www.npmjs.com/~nestjscore" target="_blank"><img src="https://img.shields.io/npm/dm/@nestjs/common.svg" alt="NPM Downloads" /></a>
<a href="https://circleci.com/gh/nestjs/nest" target="_blank"><img src="https://img.shields.io/circleci/build/github/nestjs/nest/master" alt="CircleCI" /></a>
<a href="https://discord.gg/G7Qnnhy" target="_blank"><img src="https://img.shields.io/badge/discord-online-brightgreen.svg" alt="Discord"/></a>
<a href="https://opencollective.com/nest#backer" target="_blank"><img src="https://opencollective.com/nest/backers/badge.svg" alt="Backers on Open Collective" /></a>
<a href="https://opencollective.com/nest#sponsor" target="_blank"><img src="https://opencollective.com/nest/sponsors/badge.svg" alt="Sponsors on Open Collective" /></a>
  <a href="https://paypal.me/kamilmysliwiec" target="_blank"><img src="https://img.shields.io/badge/Donate-PayPal-ff3f59.svg" alt="Donate us"/></a>
    <a href="https://opencollective.com/nest#sponsor"  target="_blank"><img src="https://img.shields.io/badge/Support%20us-Open%20Collective-41B883.svg" alt="Support us"></a>
  <a href="https://twitter.com/nestframework" target="_blank"><img src="https://img.shields.io/twitter/follow/nestframework.svg?style=social&label=Follow" alt="Follow us on Twitter"></a>
</p>
  <!--[![Backers on Open Collective](https://opencollective.com/nest/backers/badge.svg)](https://opencollective.com/nest#backer)
  [![Sponsors on Open Collective](https://opencollective.com/nest/sponsors/badge.svg)](https://opencollective.com/nest#sponsor)-->

## Description

NestJS 11 backend for SISO, built with Fastify, Prisma/PostgreSQL, Redis/BullMQ and MinIO. The repository is a domain-oriented scaffold for multi-tenant organizations, members, elections, documents, news, synchronization, blockchain integration, statistics and notifications.

## Project setup

```bash
npm ci
```

Create a local environment file before starting the Compose stack:

```powershell
Copy-Item .env.example .env
```

The values in `.env.example` are development placeholders. Replace them before exposing any service outside a local development machine.

## Architecture

```text
src/
  config/       Zod-validated environment configuration
  common/       Shared guards, decorators, filters, pipes and interceptors
  database/     Prisma client lifecycle
  cache/        Redis client lifecycle
  queue/        BullMQ processors and worker entrypoint
  storage/      MinIO object storage integration
  modules/      Domain modules, health endpoint and Prometheus metrics
prisma/         PostgreSQL schema and versioned migrations
docker/         Compose, Nginx, PgBouncer and monitoring configuration
load/k6/        Health endpoint load test
test/unit/      Unit tests
```

Requests pass through Nginx to Fastify and versioned `/api/v1` routes. DTOs are validated globally; Prisma, Redis, MinIO and BullMQ are shared infrastructure providers. Compose routes PostgreSQL through PgBouncer. Prometheus scrapes `/api/metrics`, and Grafana provisions its datasource and dashboard. Domain modules are scaffolding boundaries; business workflows still need implementation.

## Organizations API

The organizations module provides authenticated create, update, detail, cursor-list, stats and transparency endpoints, plus public organization details and an active-authority directory. Lists use `cursor` and `limit` (default 20, maximum 100) and return `{ items, nextCursor, hasMore }`. Organization creation requires `personeriaUrl`.

The stats endpoint reads `mat_view_org_stats` and caches each result in Redis for five minutes. The view must provide `organizacion_id`, `miembros_activos`, `total_miembros`, `mandatos_vigentes`, `total_mandatos`, `documentos_publicos` and `total_documentos`; transparency ratios are derived from those counters. `CORS_ORIGINS` is a comma-separated list of HTTP(S) origins without paths.

## Members and definitive-deregistration API

Member endpoints are scoped to `/api/v1/organizations/:orgId/members`; they require a valid JWT and `X-Organization-Id` matching `orgId`, and paginate with `cursor`/`limit`. Member creation looks up the person by CI. The deceased workflow requires an `evidencia` multipart file (10 MB maximum), records each decision in a hash-linked timeline, and queues `push-notification` jobs for active superior-level members. Approvals advance one level at a time; the member's lifecycle is updated across all organizations on approval, and the request closes at the hierarchy root.

## Run locally

Start the complete stack, including database migrations:

```bash
docker compose --env-file .env -f docker/docker-compose.yml up --build
```

The API is available at `http://localhost:8080`, Swagger at `http://localhost:8080/api/docs`, and the liveness endpoint at `http://localhost:8080/api/v1/health`. Grafana is at `http://localhost:3001`; Prometheus is at `http://localhost:9090`; MinIO's console is at `http://localhost:9001`.

To run outside Docker, start PostgreSQL and Redis locally, set `DATABASE_URL`, `REDIS_URL`, and `JWT_SECRET` in `.env`, then run `npm run prisma:generate`, `npm run prisma:deploy`, and `npm run start:dev`.

Run the load check against the Compose stack with `k6 run load/k6/health.js`.

## Compile and run the project

```bash
# development
$ npm run start

# watch mode
$ npm run start:dev

# production mode
$ npm run start:prod
```

## Run tests

```bash
# unit tests
$ npm run test
# end-to-end tests
$ npm run test:e2e

# test coverage
$ npm run test:cov
```

## Deployment

When you're ready to deploy your NestJS application to production, there are some key steps you can take to ensure it runs as efficiently as possible. Check out the [deployment documentation](https://docs.nestjs.com/deployment) for more information.

If you are looking for a cloud-based platform to deploy your NestJS application, check out [Mau](https://mau.nestjs.com), our official platform for deploying NestJS applications on AWS. Mau makes deployment straightforward and fast, requiring just a few simple steps:

```bash
$ npm install -g @nestjs/mau
$ mau deploy
```

With Mau, you can deploy your application in just a few clicks, allowing you to focus on building features rather than managing infrastructure.

## Resources

Check out a few resources that may come in handy when working with NestJS:

- Visit the [NestJS Documentation](https://docs.nestjs.com) to learn more about the framework.
- For questions and support, please visit our [Discord channel](https://discord.gg/G7Qnnhy).
- To dive deeper and get more hands-on experience, check out our official video [courses](https://courses.nestjs.com/).
- Deploy your application to AWS with the help of [NestJS Mau](https://mau.nestjs.com) in just a few clicks.
- Visualize your application graph and interact with the NestJS application in real-time using [NestJS Devtools](https://devtools.nestjs.com).
- Need help with your project (part-time to full-time)? Check out our official [enterprise support](https://enterprise.nestjs.com).
- To stay in the loop and get updates, follow us on [X](https://x.com/nestframework) and [LinkedIn](https://linkedin.com/company/nestjs).
- Looking for a job, or have a job to offer? Check out our official [Jobs board](https://jobs.nestjs.com).

## Support

Nest is an MIT-licensed open source project. It can grow thanks to the sponsors and support by the amazing backers. If you'd like to join them, please [read more here](https://docs.nestjs.com/support).

## Stay in touch

- Author - [Kamil Myśliwiec](https://twitter.com/kammysliwiec)
- Website - [https://nestjs.com](https://nestjs.com/)
- Twitter - [@nestframework](https://twitter.com/nestframework)

## License

Nest is [MIT licensed](https://github.com/nestjs/nest/blob/master/LICENSE).
