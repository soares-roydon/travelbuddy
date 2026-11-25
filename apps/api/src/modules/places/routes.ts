// §4.3 Taxonomy and Places routes (FR-008..025, FR-052..060, FR-099, AC-002..004, AC-018)
import { Type } from '@sinclair/typebox';
import type { FastifyPluginAsync } from 'fastify';
import type { TypeBoxTypeProvider } from '@fastify/type-provider-typebox';
import {
  PageSchema,
  PaginationQuerySchema,
  PlaceMarkerSchema,
  PlaceSchema,
  PlaceSummarySchema,
  ProblemDetailsSchema,
  TaxonomySchema,
  UUIDSchema,
} from '@travelbuddy/contracts';
import * as placesService from './service.js';
import { matchesIfNoneMatch } from './validators.js';

const RepeatableUUIDSchema = Type.Optional(
  Type.Union([UUIDSchema, Type.Array(UUIDSchema, { minItems: 1, maxItems: 50 })]),
);

const PlacesQuerySchema = Type.Object(
  {
    q: Type.Optional(Type.String({ minLength: 1, maxLength: 200 })),
    near: Type.Optional(Type.String({ minLength: 3, maxLength: 64 })),
    radiusM: Type.Optional(Type.Number({ minimum: 100, maximum: 100000 })),
    bbox: Type.Optional(Type.String({ minLength: 1, maxLength: 128 })),
    groupId: RepeatableUUIDSchema,
    interestId: RepeatableUUIDSchema,
    limit: PaginationQuerySchema.properties.limit,
    cursor: PaginationQuerySchema.properties.cursor,
  },
  { additionalProperties: false },
);

const PlaceMarkersQuerySchema = Type.Object(
  {
    bbox: Type.String({ minLength: 1, maxLength: 128 }),
    groupId: RepeatableUUIDSchema,
    limit: Type.Optional(Type.Integer({ minimum: 1, maximum: 500, default: 300 })),
  },
  { additionalProperties: false },
);

const PlaceParamsSchema = Type.Object(
  {
    placeId: UUIDSchema,
  },
  { additionalProperties: false },
);

const PlaceMarkersResponseSchema = Type.Object(
  {
    items: Type.Array(PlaceMarkerSchema),
  },
  { additionalProperties: false },
);

const DEFAULT_CDN_BASE_URL = 'http://localhost:9000/travelbuddy-media';

export const placesRoutes: FastifyPluginAsync = async (fastify) => {
  const app = fastify.withTypeProvider<TypeBoxTypeProvider>();
  const getCdnBase = () => process.env.CDN_BASE_URL ?? DEFAULT_CDN_BASE_URL;
  const publicRateLimit = { max: 60, timeWindow: '1 minute' };

  // FR-017, FR-020, FR-022, FR-099, AC-004 — Full two-level taxonomy ordered by sortOrder
  app.get(
    '/v1/taxonomy',
    {
      config: { rateLimit: publicRateLimit },
      schema: {
        querystring: Type.Object({}, { additionalProperties: false }),
        response: {
          200: TaxonomySchema,
          304: Type.Null(),
          400: ProblemDetailsSchema,
        },
      },
    },
    async (request, reply) => {
      const { data, etag } = await placesService.getTaxonomy(app.pg);
      reply.header('Cache-Control', 'public, max-age=3600');
      reply.header('ETag', etag);

      if (matchesIfNoneMatch(request.headers['if-none-match'], etag)) {
        return reply.status(304).send(null);
      }
      return data;
    },
  );

  // FR-008..025, FR-060, AC-002, AC-003 — Search, filter, and paginate active places
  app.get(
    '/v1/places',
    {
      config: { rateLimit: publicRateLimit },
      schema: {
        querystring: PlacesQuerySchema,
        response: {
          200: PageSchema(PlaceSummarySchema),
          400: ProblemDetailsSchema,
        },
      },
    },
    async (request, reply) => {
      reply.header('Cache-Control', 'no-store');
      return placesService.listPlaces(app.pg, getCdnBase(), request.query);
    },
  );

  // FR-052, FR-053, FR-058, FR-059 — Lightweight map markers within bbox
  app.get(
    '/v1/places/markers',
    {
      config: { rateLimit: publicRateLimit },
      schema: {
        querystring: PlaceMarkersQuerySchema,
        response: {
          200: PlaceMarkersResponseSchema,
          400: ProblemDetailsSchema,
        },
      },
    },
    async (request, reply) => {
      reply.header('Cache-Control', 'no-store');
      return placesService.listPlaceMarkers(app.pg, request.query);
    },
  );

  // FR-011..013, FR-059, AC-002, AC-003, AC-018 — Place detail view (max 10 newest ready photos)
  app.get(
    '/v1/places/:placeId',
    {
      config: { rateLimit: publicRateLimit },
      schema: {
        params: PlaceParamsSchema,
        querystring: Type.Object({}, { additionalProperties: false }),
        response: {
          200: PlaceSchema,
          304: Type.Null(),
          400: ProblemDetailsSchema,
          404: ProblemDetailsSchema,
        },
      },
    },
    async (request, reply) => {
      const { data, etag } = await placesService.getPlaceById(
        app.pg,
        getCdnBase(),
        request.params.placeId,
      );
      reply.header('Cache-Control', 'private, max-age=60');
      reply.header('ETag', etag);

      if (matchesIfNoneMatch(request.headers['if-none-match'], etag)) {
        return reply.status(304).send(null);
      }
      return data;
    },
  );
};
