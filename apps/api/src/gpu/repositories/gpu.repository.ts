import { sub } from "date-fns";
import { QueryTypes, Sequelize } from "sequelize";
import { inject, injectable } from "tsyringe";

import { CHAIN_DB } from "@src/chain";
import type { GpuAnalyticsQuery, GpuBreakdownQuery, GpuGeographyQuery, GpuPriceHistoryQuery } from "@src/gpu/http-schemas/gpu.schema";
import type { GpuType } from "@src/gpu/types/gpu.type";
import { toUTC } from "@src/utils";
import type { GpuConfig } from "../config/env.config";
import { GPU_CONFIG } from "../providers/config.provider";

@injectable()
export class GpuRepository {
  readonly #gpuConfig: GpuConfig;
  readonly #chainDb: Sequelize;

  constructor(@inject(CHAIN_DB) chainDb: Sequelize, @inject(GPU_CONFIG) gpuConfig: GpuConfig) {
    this.#chainDb = chainDb;
    this.#gpuConfig = gpuConfig;
  }

  async getGpuList({
    providerAddress,
    providerHostUri,
    vendor,
    model,
    memorySize
  }: {
    providerAddress?: string;
    providerHostUri?: string;
    vendor?: string;
    model?: string;
    memorySize?: string;
  }) {
    return await this.#chainDb.query<{
      hostUri: string;
      name: string;
      allocatable: number;
      allocated: number;
      modelId: string;
      vendor: string;
      modelName: string;
      interface: string;
      memorySize: string;
    }>(
      `/* gpu:list */
      WITH snapshots AS (
        SELECT DISTINCT ON("hostUri")
        ps.id AS id,
        "hostUri",
        p."owner"
        FROM provider p
        INNER JOIN "providerSnapshot" ps ON ps.id=p."lastSuccessfulSnapshotId"
        WHERE p."isOnline" IS TRUE OR ps."checkDate" >= :grace_date
      )
      SELECT DISTINCT ON (s."hostUri", n."name") s."hostUri", n."name", n."gpuAllocatable" AS allocatable, n."gpuAllocated" AS allocated, gpu."modelId", gpu.vendor, gpu.name AS "modelName", gpu.interface, gpu."memorySize"
      FROM snapshots s
      INNER JOIN "providerSnapshotNode" n ON n."snapshotId"=s.id AND n."gpuAllocatable" > 0
      LEFT JOIN "providerSnapshotNodeGPU" gpu ON gpu."snapshotNodeId" = n.id
      WHERE
        (:vendor IS NULL OR gpu.vendor = :vendor)
        AND (:model IS NULL OR gpu.name = :model)
        AND (:memory_size IS NULL OR gpu."memorySize" = :memory_size)
        AND (:provider_address IS NULL OR s."owner" = :provider_address)
        AND (:provider_hosturi IS NULL OR s."hostUri" = :provider_hosturi)
  `,
      {
        type: QueryTypes.SELECT,
        replacements: {
          vendor: vendor ?? null,
          model: model ?? null,
          memory_size: memorySize ?? null,
          provider_address: providerAddress ?? null,
          provider_hosturi: providerHostUri ?? null,
          grace_date: toUTC(sub(new Date(), { minutes: this.#gpuConfig.PROVIDER_UPTIME_GRACE_PERIOD_MINUTES }))
        }
      }
    );
  }

  async getGpuBreakdown({ vendor, model }: GpuBreakdownQuery) {
    const result = await this.#chainDb.query<{
      date: Date;
      vendor: string;
      model: string;
      provider_count: number;
      node_count: number;
      total_gpus: number;
      leased_gpus: number;
      gpuUtilization: number;
    }>(
      `/* gpu:breakdown */
        WITH UTILIZATION AS (
          SELECT
              d."date",
              COALESCE(gpu."vendor", 'Unknown') as "vendor",
              COALESCE(gpu."name", 'Unknown') as "model",
              COALESCE(COUNT(DISTINCT "dailyProviderStats"."hostUri"), 0) as provider_count,
              COALESCE(COUNT(DISTINCT n.id), 0) as node_count,
              COALESCE(COUNT(gpu.id), 0) as total_gpus,
              LEAST(COALESCE(CAST(ROUND(SUM(
                  CAST(n."gpuAllocated" as float) /
                  NULLIF((SELECT COUNT(*)
                          FROM "providerSnapshotNodeGPU" subgpu
                          WHERE subgpu."snapshotNodeId" = n.id), 0)
              )) as int), 0), COUNT(gpu.id))  as leased_gpus,
              LEAST(CAST(COALESCE(
                  SUM(
                      CAST(n."gpuAllocated" as float) /
                      NULLIF((SELECT COUNT(*)
                              FROM "providerSnapshotNodeGPU" subgpu
                              WHERE subgpu."snapshotNodeId" = n.id), 0)
                  ) * 100.0 / NULLIF(COUNT(gpu.id), 0)
              , 0) as numeric(10,2)), 100.00) as "gpuUtilization"
          FROM "day" d
          INNER JOIN (
              SELECT DISTINCT ON("hostUri", DATE("checkDate"))
                  ps.id as "snapshotId",
                  "hostUri",
                  DATE("checkDate") AS date,
                  ps."isOnline"
              FROM "providerSnapshot" ps
              INNER JOIN "provider" ON "provider"."owner" = ps."owner"
              WHERE ps."isLastSuccessOfDay" = TRUE
              ORDER BY "hostUri", DATE("checkDate"), "checkDate" DESC
          ) "dailyProviderStats" ON DATE(d."date") = "dailyProviderStats"."date"
          INNER JOIN "providerSnapshotNode" n ON n."snapshotId" = "dailyProviderStats"."snapshotId" AND n."gpuAllocatable" > 0
          LEFT JOIN "providerSnapshotNodeGPU" gpu ON gpu."snapshotNodeId" = n.id
          WHERE (:vendor IS NULL OR LOWER(gpu."vendor") = LOWER(:vendor))
          AND (:model IS NULL OR LOWER(gpu."name") = LOWER(:model))
          GROUP BY d."date", gpu."vendor", gpu."name"
          ORDER BY d."date" ASC, gpu."vendor", gpu."name"
      )
      SELECT * FROM UTILIZATION
        `,
      {
        type: QueryTypes.SELECT,
        replacements: {
          vendor: vendor ?? null,
          model: model ?? null
        }
      }
    );

    return result.map(row => ({
      date: row.date,
      vendor: row.vendor,
      model: row.model,
      providerCount: row.provider_count,
      nodeCount: row.node_count,
      totalGpus: row.total_gpus,
      leasedGpus: row.leased_gpus,
      gpuUtilization: row.gpuUtilization
    }));
  }

  async getGpusForPricing() {
    const gpuNodes = await this.#chainDb.query<{
      hostUri: string;
      owner: string;
      name: string;
      allocatable: number;
      allocated: number;
      modelId: string;
      vendor: string;
      modelName: string;
      interface: string;
      memorySize: string;
    }>(
      `/* gpu:pricing */
      WITH snapshots AS (
        SELECT DISTINCT ON("hostUri")
        ps.id AS id,
        "hostUri",
        p."owner"
        FROM provider p
        INNER JOIN "providerSnapshot" ps ON ps.id=p."lastSuccessfulSnapshotId"
        WHERE p."isOnline" IS TRUE OR ps."checkDate" >= :grace_date
        ORDER BY p."hostUri", p."createdHeight" DESC
      )
      SELECT s."hostUri", s."owner", n."name", n."gpuAllocatable" AS allocatable, LEAST(n."gpuAllocated", n."gpuAllocatable") AS allocated, gpu."modelId", gpu.vendor, gpu.name AS "modelName", gpu.interface, gpu."memorySize"
      FROM snapshots s
      INNER JOIN "providerSnapshotNode" n ON n."snapshotId"=s.id AND n."gpuAllocatable" > 0
      LEFT JOIN LATERAL (
        SELECT gpu.*
        FROM "providerSnapshotNodeGPU" gpu
        WHERE gpu."snapshotNodeId" = n.id
        LIMIT 1
      ) gpu ON true
      WHERE
        gpu.vendor IS NOT NULL
  `,
      {
        type: QueryTypes.SELECT,
        replacements: {
          grace_date: toUTC(sub(new Date(), { minutes: this.#gpuConfig.PROVIDER_UPTIME_GRACE_PERIOD_MINUTES }))
        }
      }
    );

    const gpus: GpuType[] = [];

    for (const gpuNode of gpuNodes) {
      const nodeInfo = { owner: gpuNode.owner, hostUri: gpuNode.hostUri, allocated: gpuNode.allocated, allocatable: gpuNode.allocatable };

      const existingGpu = gpus.find(
        x => x.vendor === gpuNode.vendor && x.model === gpuNode.modelName && x.interface === gpuNode.interface && x.ram === gpuNode.memorySize
      );

      if (existingGpu) {
        existingGpu.allocatable += gpuNode.allocatable;
        existingGpu.allocated += gpuNode.allocated;

        const existingProvider = existingGpu.providers.find(p => p.hostUri === gpuNode.hostUri);
        if (!existingProvider) {
          existingGpu.providers.push(nodeInfo);
        } else {
          existingProvider.allocated += gpuNode.allocated;
          existingProvider.allocatable += gpuNode.allocatable;
        }

        existingGpu.availableProviders = existingGpu.providers.filter(p => p.allocated < p.allocatable);
      } else {
        gpus.push({
          vendor: gpuNode.vendor,
          model: gpuNode.modelName,
          ram: gpuNode.memorySize,
          interface: gpuNode.interface,
          allocatable: gpuNode.allocatable,
          allocated: gpuNode.allocated,
          providers: [nodeInfo],
          availableProviders: gpuNode.allocated < gpuNode.allocatable ? [nodeInfo] : []
        });
      }
    }

    return gpus;
  }

  async getGpuPriceHistory(query: GpuPriceHistoryQuery) {
    const days = query.days ?? 90;
    const conditions: string[] = [`"date" >= CURRENT_DATE - INTERVAL '${days} days'`];
    const replacements: Record<string, string> = {};

    if (query.vendor) {
      conditions.push(`"vendor" = :vendor`);
      replacements.vendor = query.vendor;
    }
    if (query.model) {
      conditions.push(`"model" = :model`);
      replacements.model = query.model;
    }

    const where = conditions.join(" AND ");

    return this.#chainDb.query(
      `SELECT
        "date"::text as date,
        "vendor",
        "model",
        "interface",
        "ram",
        "min_price_usd" as "minPriceUsd",
        "max_price_usd" as "maxPriceUsd",
        "avg_price_usd" as "avgPriceUsd",
        "median_price_usd" as "medianPriceUsd",
        "min_price_uakt" as "minPriceUakt",
        "max_price_uakt" as "maxPriceUakt",
        "avg_price_uakt" as "avgPriceUakt",
        "median_price_uakt" as "medianPriceUakt",
        "bid_count" as "bidCount",
        "provider_count" as "providerCount",
        "total_supply" as "totalSupply",
        "total_leased" as "totalLeased"
      FROM "gpu_price_history"
      WHERE ${where}
      ORDER BY "date" ASC, "vendor" ASC, "model" ASC`,
      {
        type: QueryTypes.SELECT,
        replacements
      }
    );
  }

  async getUnfulfilledDemand(query: GpuAnalyticsQuery) {
    const days = query.days ?? 90;
    const conditions: string[] = [
      `dgr."gpuUnits" > 0`,
      `d."closedHeight" IS NOT NULL`,
      `l.id IS NULL`,
      `b."datetime" >= NOW() - INTERVAL '${days} days'`
    ];
    const replacements: Record<string, string> = {};

    if (query.vendor) {
      conditions.push(`dgr."gpuVendor" = :vendor`);
      replacements.vendor = query.vendor;
    }
    if (query.model) {
      conditions.push(`dgr."gpuModel" = :model`);
      replacements.model = query.model;
    }

    return this.#chainDb.query(
      `SELECT
        b."datetime"::date::text as date,
        dgr."gpuVendor" as vendor,
        dgr."gpuModel" as model,
        COUNT(DISTINCT d.id)::int as "unfulfilledCount",
        SUM(dgr."gpuUnits" * dgr."count")::int as "totalGpuUnitsRequested"
      FROM deployment d
      INNER JOIN "deploymentGroup" dg ON d.id = dg."deploymentId"
      INNER JOIN "deploymentGroupResource" dgr ON dg.id = dgr."deploymentGroupId"
      INNER JOIN block b ON d."closedHeight" = b.height
      LEFT JOIN lease l ON d.id = l."deploymentId"
      WHERE ${conditions.join(" AND ")}
      GROUP BY b."datetime"::date, dgr."gpuVendor", dgr."gpuModel"
      ORDER BY date ASC`,
      { type: QueryTypes.SELECT, replacements }
    );
  }

  async getBidConversion(query: GpuAnalyticsQuery) {
    const days = query.days ?? 90;
    const conditions: string[] = [
      `dgr."gpuUnits" > 0`,
      `blk."datetime" >= NOW() - INTERVAL '${days} days'`
    ];
    const replacements: Record<string, string> = {};

    if (query.vendor) {
      conditions.push(`dgr."gpuVendor" = :vendor`);
      replacements.vendor = query.vendor;
    }
    if (query.model) {
      conditions.push(`dgr."gpuModel" = :model`);
      replacements.model = query.model;
    }

    return this.#chainDb.query(
      `SELECT
        dgr."gpuVendor" as vendor,
        dgr."gpuModel" as model,
        COUNT(DISTINCT b.id)::int as "totalBids",
        COUNT(DISTINCT l.id)::int as "wonBids",
        (COUNT(DISTINCT b.id) - COUNT(DISTINCT l.id))::int as "lostBids",
        ROUND(COUNT(DISTINCT l.id)::numeric / NULLIF(COUNT(DISTINCT b.id), 0) * 100, 2)::float as "conversionRate"
      FROM bid b
      INNER JOIN deployment d ON b.owner = d.owner AND b.dseq = d.dseq
      INNER JOIN "deploymentGroup" dg ON d.id = dg."deploymentId" AND b.gseq = dg.gseq
      INNER JOIN "deploymentGroupResource" dgr ON dg.id = dgr."deploymentGroupId"
      LEFT JOIN lease l ON b.owner = l.owner AND b.dseq = l.dseq AND b.gseq = l.gseq
        AND b.oseq = l.oseq AND b.provider = l."providerAddress"
      INNER JOIN block blk ON b."createdHeight" = blk.height
      WHERE ${conditions.join(" AND ")}
      GROUP BY dgr."gpuVendor", dgr."gpuModel"
      ORDER BY "totalBids" DESC`,
      { type: QueryTypes.SELECT, replacements }
    );
  }

  async getLeaseChurn(query: GpuAnalyticsQuery) {
    const days = query.days ?? 90;
    const conditions: string[] = [
      `l."gpuUnits" > 0`,
      `l."gpuVendor" IS NOT NULL`,
      `b."datetime" >= NOW() - INTERVAL '${days} days'`
    ];
    const replacements: Record<string, string> = {};

    if (query.vendor) {
      conditions.push(`l."gpuVendor" = :vendor`);
      replacements.vendor = query.vendor;
    }
    if (query.model) {
      conditions.push(`l."gpuModel" = :model`);
      replacements.model = query.model;
    }

    return this.#chainDb.query(
      `SELECT
        l."gpuVendor" as vendor,
        l."gpuModel" as model,
        COUNT(*)::int as "totalLeases",
        COUNT(CASE WHEN l."closedHeight" IS NOT NULL THEN 1 END)::int as "closedLeases",
        COUNT(CASE WHEN l."closedHeight" IS NULL THEN 1 END)::int as "activeLeases",
        ROUND(AVG(CASE WHEN l."closedHeight" IS NOT NULL
          THEN (l."closedHeight" - l."createdHeight") * 6.0 / 3600.0
          ELSE NULL END)::numeric, 2)::float as "avgDurationHours",
        ROUND(PERCENTILE_CONT(0.5) WITHIN GROUP (
          ORDER BY CASE WHEN l."closedHeight" IS NOT NULL
            THEN (l."closedHeight" - l."createdHeight") * 6.0 / 3600.0
            ELSE NULL END
        )::numeric, 2)::float as "medianDurationHours",
        SUM(l."gpuUnits")::int as "totalGpuUnits"
      FROM lease l
      INNER JOIN block b ON l."createdHeight" = b.height
      WHERE ${conditions.join(" AND ")}
      GROUP BY l."gpuVendor", l."gpuModel"
      ORDER BY "totalLeases" DESC`,
      { type: QueryTypes.SELECT, replacements }
    );
  }

  async getGpuGeography(query: GpuGeographyQuery) {
    const conditions: string[] = [
      `(p."isOnline" = TRUE OR ps."checkDate" >= NOW() - INTERVAL '30 minutes')`,
      `gpu."vendor" IS NOT NULL`,
      `n."gpuAllocatable" > 0`
    ];
    const replacements: Record<string, string> = {};

    if (query.vendor) {
      conditions.push(`gpu."vendor" = :vendor`);
      replacements.vendor = query.vendor;
    }
    if (query.model) {
      conditions.push(`gpu."name" = :model`);
      replacements.model = query.model;
    }

    return this.#chainDb.query(
      `SELECT
        p."ipCountry" as country,
        p."ipCountryCode" as "countryCode",
        p."ipRegion" as region,
        gpu."vendor",
        gpu."name" as model,
        COUNT(DISTINCT p.owner)::int as "providerCount",
        COUNT(gpu.id)::int as "gpuCount",
        SUM(n."gpuAllocatable")::int as allocatable,
        SUM(n."gpuAllocated")::int as allocated
      FROM provider p
      INNER JOIN "providerSnapshot" ps ON p."lastSuccessfulSnapshotId" = ps.id
      INNER JOIN "providerSnapshotNode" n ON ps.id = n."snapshotId"
      INNER JOIN "providerSnapshotNodeGPU" gpu ON n.id = gpu."snapshotNodeId"
      WHERE ${conditions.join(" AND ")}
      GROUP BY p."ipCountry", p."ipCountryCode", p."ipRegion", gpu."vendor", gpu."name"
      ORDER BY "gpuCount" DESC`,
      { type: QueryTypes.SELECT, replacements }
    );
  }
}
