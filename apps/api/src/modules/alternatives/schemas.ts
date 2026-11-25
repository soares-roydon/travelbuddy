import { Type, type Static } from '@sinclair/typebox';
import {
  AlternativeResultSchema,
  AlternativesSearchBodySchema,
  ApplyAlternativeBodySchema,
  LiveTripSchema,
  ProblemDetailsSchema,
  UUIDSchema,
} from '@travelbuddy/contracts';

export const TripIdParamsSchema = Type.Object(
  { tripId: UUIDSchema },
  { additionalProperties: false },
);
export type TripIdParams = Static<typeof TripIdParamsSchema>;

export const IdempotencyHeaderSchema = Type.Object(
  {
    'idempotency-key': Type.Optional(Type.String({ minLength: 1, maxLength: 80 })),
  },
  { additionalProperties: true },
);

export const AlternativesSearchResponseSchema = Type.Object(
  {
    items: Type.Array(AlternativeResultSchema),
  },
  { additionalProperties: false },
);
export type AlternativesSearchResponse = Static<typeof AlternativesSearchResponseSchema>;

export {
  AlternativesSearchBodySchema,
  ApplyAlternativeBodySchema,
  LiveTripSchema,
  ProblemDetailsSchema,
};
export type AlternativesSearchBody = Static<typeof AlternativesSearchBodySchema>;
export type ApplyAlternativeBody = Static<typeof ApplyAlternativeBodySchema>;
