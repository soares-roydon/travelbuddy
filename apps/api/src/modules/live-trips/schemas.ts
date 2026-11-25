import { Type, type Static } from '@sinclair/typebox';
import {
  ISODateTimeSchema,
  LiveTripSchema,
  MarkStopBodySchema,
  PageSchema,
  PaginationQuerySchema,
  ProblemDetailsSchema,
  RouteLegSchema,
  UUIDSchema,
  WsTicketResponseSchema,
} from '@travelbuddy/contracts';

export const TripIdParamsSchema = Type.Object(
  { tripId: UUIDSchema },
  { additionalProperties: false },
);
export type TripIdParams = Static<typeof TripIdParamsSchema>;

export const TripStopParamsSchema = Type.Object(
  {
    tripId: UUIDSchema,
    stopId: UUIDSchema,
  },
  { additionalProperties: false },
);
export type TripStopParams = Static<typeof TripStopParamsSchema>;

export const StartLiveTripBodySchema = Type.Object(
  {
    itineraryId: UUIDSchema,
    dayNo: Type.Optional(Type.Integer({ minimum: 1, maximum: 14, default: 1 })),
  },
  { additionalProperties: false },
);
export type StartLiveTripBody = Static<typeof StartLiveTripBodySchema>;

export const ListLiveTripsQuerySchema = PaginationQuerySchema;
export type ListLiveTripsQuery = Static<typeof ListLiveTripsQuerySchema>;

// API §4.6: History contains statuses and visit times/counts only, never locations (FR-072).
export const LiveTripSummarySchema = Type.Object(
  {
    id: UUIDSchema,
    itineraryId: UUIDSchema,
    dayNo: Type.Integer({ minimum: 1, maximum: 14 }),
    status: Type.Union([Type.Literal('active'), Type.Literal('ended')]),
    startedAt: ISODateTimeSchema,
    endedAt: Type.Union([ISODateTimeSchema, Type.Null()]),
    visitedCount: Type.Integer({ minimum: 0 }),
    skippedCount: Type.Integer({ minimum: 0 }),
    stopCount: Type.Integer({ minimum: 0 }),
  },
  { additionalProperties: false },
);
export type LiveTripSummary = Static<typeof LiveTripSummarySchema>;

export const LiveTripSummaryPageSchema = PageSchema(LiveTripSummarySchema);

export const LiveTripRoutesResponseSchema = Type.Object(
  {
    legs: Type.Array(RouteLegSchema),
  },
  { additionalProperties: false },
);
export type RouteLeg = Static<typeof RouteLegSchema>;
export type LiveTripRoutesResponse = Static<typeof LiveTripRoutesResponseSchema>;

export const IdempotencyHeaderSchema = Type.Object(
  {
    'idempotency-key': Type.Optional(Type.String({ minLength: 1, maxLength: 80 })),
  },
  { additionalProperties: true },
);

export {
  LiveTripSchema,
  MarkStopBodySchema,
  ProblemDetailsSchema,
  WsTicketResponseSchema,
};
export type MarkStopBody = Static<typeof MarkStopBodySchema>;
