import { z } from "@hono/zod-openapi";

export const ListGpuQuerySchema = z.object({
  provider: z.string().optional(),
  vendor: z.string().optional(),
  model: z.string().optional(),
  memory_size: z.string().optional()
});
export const ListGpuResponseSchema = z.object({
  gpus: z.object({
    total: z.object({
      allocatable: z.number(),
      allocated: z.number()
    }),
    details: z.record(
      z.string(),
      z.array(
        z.object({
          model: z.string(),
          ram: z.string(),
          interface: z.string(),
          allocatable: z.number(),
          allocated: z.number()
        })
      )
    )
  })
});
export type ListGpuResponse = z.infer<typeof ListGpuResponseSchema>;

export const ListGpuModelsResponseSchema = z.array(
  z.object({
    name: z.string(),
    models: z.array(
      z.object({
        name: z.string(),
        memory: z.array(z.string()),
        interface: z.array(z.string())
      })
    )
  })
);

export const GpuBreakdownQuerySchema = z.object({
  vendor: z.string().optional(),
  model: z.string().optional()
});
export const GpuBreakdownResponseSchema = z.array(
  z.object({
    date: z.string(),
    vendor: z.string(),
    model: z.string(),
    providerCount: z.number(),
    nodeCount: z.number(),
    totalGpus: z.number(),
    leasedGpus: z.number(),
    gpuUtilization: z.number()
  })
);
export type GpuBreakdownQuery = z.infer<typeof GpuBreakdownQuerySchema>;

export const GpuPricesResponseSchema = z.object({
  availability: z.object({
    total: z.number(),
    available: z.number()
  }),
  models: z.array(
    z.object({
      vendor: z.string(),
      model: z.string(),
      ram: z.string(),
      interface: z.string(),
      availability: z.object({
        total: z.number(),
        available: z.number()
      }),
      providerAvailability: z.object({
        total: z.number(),
        available: z.number()
      }),
      price: z
        .object({
          currency: z.string().openapi({ example: "USD" }),
          min: z.number(),
          max: z.number(),
          avg: z.number(),
          weightedAverage: z.number(),
          med: z.number()
        })
        .nullable()
    })
  )
});
export type GpuPricesResponse = z.infer<typeof GpuPricesResponseSchema>;

export const GpuPriceHistoryQuerySchema = z.object({
  vendor: z.string().optional(),
  model: z.string().optional(),
  days: z.coerce.number().int().min(1).max(365).default(90).optional()
});
export type GpuPriceHistoryQuery = z.infer<typeof GpuPriceHistoryQuerySchema>;

export const GpuPriceHistoryResponseSchema = z.array(
  z.object({
    date: z.string(),
    vendor: z.string(),
    model: z.string(),
    interface: z.string().nullable(),
    ram: z.string().nullable(),
    minPriceUsd: z.number().nullable(),
    maxPriceUsd: z.number().nullable(),
    avgPriceUsd: z.number().nullable(),
    medianPriceUsd: z.number().nullable(),
    minPriceUakt: z.number().nullable(),
    maxPriceUakt: z.number().nullable(),
    avgPriceUakt: z.number().nullable(),
    medianPriceUakt: z.number().nullable(),
    bidCount: z.number(),
    providerCount: z.number(),
    totalSupply: z.number(),
    totalLeased: z.number()
  })
);

// Shared query schema for time-range + GPU filter endpoints
export const GpuAnalyticsQuerySchema = z.object({
  vendor: z.string().optional(),
  model: z.string().optional(),
  days: z.coerce.number().int().min(1).max(365).default(90).optional()
});
export type GpuAnalyticsQuery = z.infer<typeof GpuAnalyticsQuerySchema>;

export const GpuUnfulfilledDemandResponseSchema = z.array(
  z.object({
    date: z.string(),
    vendor: z.string().nullable(),
    model: z.string().nullable(),
    unfulfilledCount: z.number(),
    totalGpuUnitsRequested: z.number()
  })
);

export const GpuBidConversionResponseSchema = z.array(
  z.object({
    vendor: z.string().nullable(),
    model: z.string().nullable(),
    totalBids: z.number(),
    wonBids: z.number(),
    lostBids: z.number(),
    conversionRate: z.number()
  })
);

export const GpuLeaseChurnResponseSchema = z.array(
  z.object({
    vendor: z.string().nullable(),
    model: z.string().nullable(),
    totalLeases: z.number(),
    closedLeases: z.number(),
    activeLeases: z.number(),
    avgDurationHours: z.number().nullable(),
    medianDurationHours: z.number().nullable(),
    totalGpuUnits: z.number()
  })
);

// Geographic endpoint uses no time filter (current snapshot)
export const GpuGeographyQuerySchema = z.object({
  vendor: z.string().optional(),
  model: z.string().optional()
});
export type GpuGeographyQuery = z.infer<typeof GpuGeographyQuerySchema>;

export const GpuGeographyResponseSchema = z.array(
  z.object({
    country: z.string().nullable(),
    countryCode: z.string().nullable(),
    region: z.string().nullable(),
    vendor: z.string(),
    model: z.string(),
    providerCount: z.number(),
    gpuCount: z.number(),
    allocatable: z.number(),
    allocated: z.number()
  })
);
