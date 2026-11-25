import { Type, type Static } from '@sinclair/typebox';
import {
  GenerateItineraryBodySchema,
  ISODateSchema,
  ISODateTimeSchema,
  ItineraryDraftSchema,
  ItineraryInputSchema,
  ItinerarySchema,
  PageSchema,
  PaginationQuerySchema,
  ProblemDetailsSchema,
  RouteLegSchema,
  UUIDSchema,
} from '@travelbuddy/contracts';

export const ItineraryIdParamsSchema = Type.Object(
  { itineraryId: UUIDSchema },
  { additionalProperties: false },
);
export type ItineraryIdParams = Static<typeof ItineraryIdParamsSchema>;

export const IdempotencyHeaderSchema = Type.Object(
  {
    'idempotency-key': Type.Optional(Type.String({ minLength: 1, maxLength: 80 })),
  },
  { additionalProperties: true },
);

export const IfMatchHeaderSchema = Type.Object(
  {
    'if-match': Type.Optional(Type.String({ minLength: 1 })),
  },
  { additionalProperties: true },
);

// API spec §4.4: Page<ItinerarySummary>
export const ItinerarySummarySchema = Type.Object(
  {
    id: UUIDSchema,
    title: Type.Union([Type.String({ maxLength: 80 }), Type.Null()]),
    startDate: ISODateSchema,
    dayCount: Type.Integer({ minimum: 0 }),
    stopCount: Type.Integer({ minimum: 0 }),
    updatedAt: ISODateTimeSchema,
  },
  { additionalProperties: false },
);
export type ItinerarySummary = Static<typeof ItinerarySummarySchema>;

export const ItinerarySummaryPageSchema = PageSchema(ItinerarySummarySchema);

// API spec §4.4: PATCH /v1/itineraries/{itineraryId}
export const PatchItineraryBodySchema = Type.Object(
  {
    title: Type.Optional(Type.Union([Type.String({ maxLength: 80 }), Type.Null()])),
  },
  { additionalProperties: false },
);
export type PatchItineraryBody = Static<typeof PatchItineraryBodySchema>;

// API spec §3 / §4.4: GET /v1/itineraries/{itineraryId}/routes -> RoutesResponse
export const DayRoutesSchema = Type.Object(
  {
    dayNo: Type.Integer({ minimum: 1, maximum: 14 }),
    legs: Type.Array(RouteLegSchema),
  },
  { additionalProperties: false },
);

export const RoutesResponseSchema = Type.Object(
  {
    days: Type.Array(DayRoutesSchema),
  },
  { additionalProperties: false },
);
export type RoutesResponse = Static<typeof RoutesResponseSchema>;

export {
  GenerateItineraryBodySchema,
  ItineraryDraftSchema,
  ItineraryInputSchema,
  ItinerarySchema,
  PaginationQuerySchema,
  ProblemDetailsSchema,
};
