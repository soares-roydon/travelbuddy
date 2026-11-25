import { Type, type Static } from '@sinclair/typebox';
import {
  CreateMediaUploadBodySchema,
  ISODateTimeSchema,
  MediaUploadSchema,
  PageSchema,
  PaginationQuerySchema,
  PhotoSchema,
  ReviewSchema,
  UUIDSchema,
} from '@travelbuddy/contracts';

export const PlaceIdParamsSchema = Type.Object(
  { placeId: UUIDSchema },
  { additionalProperties: false },
);
export type PlaceIdParams = Static<typeof PlaceIdParamsSchema>;

export const ReviewIdParamsSchema = Type.Object(
  { reviewId: UUIDSchema },
  { additionalProperties: false },
);
export type ReviewIdParams = Static<typeof ReviewIdParamsSchema>;

export const UploadIdParamsSchema = Type.Object(
  { uploadId: UUIDSchema },
  { additionalProperties: false },
);
export type UploadIdParams = Static<typeof UploadIdParamsSchema>;

export const ReviewSortSchema = Type.Union([
  Type.Literal('recent'),
  Type.Literal('rating_desc'),
  Type.Literal('rating_asc'),
]);
export type ReviewSort = Static<typeof ReviewSortSchema>;

export const ListPlaceReviewsQuerySchema = Type.Object(
  {
    sort: Type.Optional(ReviewSortSchema),
    limit: Type.Optional(Type.Integer({ minimum: 1, maximum: 50, default: 20 })),
    cursor: Type.Optional(Type.String({ minLength: 1 })),
  },
  { additionalProperties: false },
);
export type ListPlaceReviewsQuery = Static<typeof ListPlaceReviewsQuerySchema>;

export const ListPlacePhotosQuerySchema = PaginationQuerySchema;
export type ListPlacePhotosQuery = Static<typeof ListPlacePhotosQuerySchema>;

export const ListMyReviewsQuerySchema = PaginationQuerySchema;
export type ListMyReviewsQuery = Static<typeof ListMyReviewsQuerySchema>;

export const IdempotencyHeaderSchema = Type.Object(
  {
    'idempotency-key': Type.Optional(Type.String({ minLength: 1, maxLength: 80 })),
  },
  { additionalProperties: true },
);

export const CreateReviewBodySchema = Type.Object(
  {
    rating: Type.Integer({ minimum: 1, maximum: 5 }),
    body: Type.Optional(Type.String({ maxLength: 2000 })),
    photoUploadIds: Type.Optional(Type.Array(UUIDSchema, { maxItems: 5 })),
  },
  { additionalProperties: false },
);
export type CreateReviewBody = Static<typeof CreateReviewBodySchema>;

export const UpdateReviewBodySchema = Type.Object(
  {
    rating: Type.Optional(Type.Integer({ minimum: 1, maximum: 5 })),
    body: Type.Optional(
      Type.Unsafe<string | null>({ type: ['string', 'null'], maxLength: 2000 }),
    ),
    addPhotoUploadIds: Type.Optional(Type.Array(UUIDSchema)),
    removePhotoIds: Type.Optional(Type.Array(UUIDSchema)),
  },
  { additionalProperties: false },
);
export type UpdateReviewBody = Static<typeof UpdateReviewBodySchema>;

export const ReportReasonSchema = Type.Union([
  Type.Literal('spam'),
  Type.Literal('abusive'),
  Type.Literal('inappropriate_photo'),
  Type.Literal('other'),
]);
export type ReportReason = Static<typeof ReportReasonSchema>;

export const ReportReviewBodySchema = Type.Object(
  {
    reason: ReportReasonSchema,
    details: Type.Optional(Type.String({ maxLength: 1000 })),
  },
  { additionalProperties: false },
);
export type ReportReviewBody = Static<typeof ReportReviewBodySchema>;

export const CreateMediaUploadResponseSchema = Type.Object(
  {
    upload: MediaUploadSchema,
    put: Type.Object(
      {
        url: Type.String({ format: 'uri' }),
        headers: Type.Record(Type.String(), Type.String()),
        expiresAt: ISODateTimeSchema,
      },
      { additionalProperties: false },
    ),
  },
  { additionalProperties: false },
);
export type CreateMediaUploadResponse = Static<typeof CreateMediaUploadResponseSchema>;

export const ReviewPageSchema = PageSchema(ReviewSchema);
export const PhotoPageSchema = PageSchema(PhotoSchema);

export { CreateMediaUploadBodySchema, MediaUploadSchema, ReviewSchema };
