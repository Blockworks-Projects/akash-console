import { IBC_USDC_DENOMS } from "@akashnetwork/database/chainDefinitions";
import { GpuPriceHistory } from "@akashnetwork/database/dbSchemas/akash";
import { Day } from "@akashnetwork/database/dbSchemas/base";
import { Op } from "sequelize";

import { sequelize } from "@src/db/dbConnection";
import { decodeMsg, uint8arrayToString } from "@src/shared/utils/protobuf";

const AVERAGE_BLOCK_TIME = 6;
const BLOCKS_PER_HOUR = (60 * 60) / AVERAGE_BLOCK_TIME;

function getGpusFromAttributes(attributes: { key: string; value: string }[]) {
  return attributes
    .filter(attr => attr.key.startsWith("vendor/") && attr.value === "true")
    .map(attr => {
      const vendor = /vendor\/([^/]+)/.exec(attr.key)?.[1];
      const model = /model\/([^/]+)/.exec(attr.key)?.[1];
      const ram = /ram\/([^/]+)/.exec(attr.key)?.[1];
      const iface = /interface\/([^/]+)/.exec(attr.key)?.[1];
      return { vendor: vendor ?? "", model: model ?? "", ram: ram ?? "", interface: iface ?? "" };
    });
}

interface GpuBidPrice {
  vendor: string;
  model: string;
  ram: string;
  interface: string;
  hourlyPriceUsd: number;
  hourlyPriceUakt: number;
  provider: string;
}

export async function updateGpuPriceHistory() {
  // Find the latest date we have data for
  const [latestRow] = await sequelize.query<{ date: string }>(`SELECT MAX("date") as date FROM "gpu_price_history"`, {
    type: "SELECT" as any
  });

  const latestDate = latestRow?.date ? new Date(latestRow.date) : null;

  // Find days that need processing
  const whereClause: any = {
    aktPrice: { [Op.not]: null }
  };
  if (latestDate) {
    whereClause.date = { [Op.gt]: latestDate };
  }

  const days = await Day.findAll({
    where: whereClause,
    order: [["date", "ASC"]]
  });

  // Don't process today (incomplete data)
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  const daysToProcess = days.filter(d => d.date < today);

  if (daysToProcess.length === 0) {
    console.log("GPU Price History: no days to process.");
    return;
  }

  console.log(`GPU Price History: processing ${daysToProcess.length} days.`);

  for (const day of daysToProcess) {
    await processDay(day);
  }
}

async function processDay(day: Day) {
  const dateStr = day.date.toISOString().substring(0, 10);
  console.log(`GPU Price History: processing ${dateStr}...`);

  const aktPrice = day.aktPrice;
  if (!aktPrice) return;

  // Query all MsgCreateBid messages for this day's block range
  const bidMessages = await sequelize.query<{
    type: string;
    data: Buffer;
    height: number;
  }>(
    `SELECT m."type", m."data", m."height"
     FROM "message" m
     INNER JOIN "block" b ON b."height" = m."height"
     WHERE b."dayId" = :dayId
       AND m."type" IN ('/akash.market.v1beta4.MsgCreateBid', '/akash.market.v1beta5.MsgCreateBid')`,
    {
      replacements: { dayId: day.id },
      type: "SELECT" as any
    }
  );

  // Decode bids and extract GPU pricing
  const gpuBids: GpuBidPrice[] = [];

  for (const msg of bidMessages) {
    try {
      const decoded = decodeMsg(msg.type, msg.data) as any;

      const denom = decoded?.price?.denom;
      const isUakt = denom === "uakt";
      const isUsdc = IBC_USDC_DENOMS.includes(denom);
      if (!isUakt && !isUsdc) continue;

      const resourcesOffer = decoded.resourcesOffer;
      if (!resourcesOffer) continue;

      const bidGpus = resourcesOffer
        .filter((r: any) => {
          const gpuVal = r.resources?.gpu?.units?.val;
          return gpuVal ? parseInt(uint8arrayToString(gpuVal)) > 0 : false;
        })
        .flatMap((r: any) => (r.resources?.gpu?.attributes ? getGpusFromAttributes(r.resources.gpu.attributes) : []));

      // Only include single-GPU bids for pricing accuracy
      if (bidGpus.length !== 1) continue;

      const gpu = bidGpus[0];
      const blockPrice = parseFloat(decoded.price.amount);

      let hourlyPriceUsd: number;
      let hourlyPriceUakt: number;

      if (isUsdc) {
        hourlyPriceUsd = (BLOCKS_PER_HOUR * blockPrice) / 1_000_000;
        hourlyPriceUakt = aktPrice > 0 ? (hourlyPriceUsd / aktPrice) * 1_000_000 : 0;
      } else {
        hourlyPriceUsd = (BLOCKS_PER_HOUR * blockPrice * aktPrice) / 1_000_000;
        hourlyPriceUakt = BLOCKS_PER_HOUR * blockPrice;
      }

      const provider = decoded.id?.provider ?? decoded.provider ?? "";

      gpuBids.push({
        vendor: gpu.vendor,
        model: gpu.model,
        ram: gpu.ram,
        interface: gpu.interface,
        hourlyPriceUsd,
        hourlyPriceUakt,
        provider
      });
    } catch {
      // Skip undecodable messages
    }
  }

  // Get GPU supply/leased from provider snapshots for this day
  const supplyData = await sequelize.query<{
    vendor: string;
    model: string;
    ram: string;
    interface: string;
    total_supply: string;
    total_leased: string;
  }>(
    `SELECT
       g."vendor", g."name" as model, g."memorySize" as ram, g."interface",
       COUNT(g."id")::text as total_supply,
       SUM(CASE WHEN n."gpuAllocated" > 0 THEN 1 ELSE 0 END)::text as total_leased
     FROM "providerSnapshot" ps
     INNER JOIN "providerSnapshotNode" n ON n."snapshotId" = ps."id"
     INNER JOIN "providerSnapshotNodeGPU" g ON g."snapshotNodeId" = n."id"
     WHERE ps."isLastSuccessOfDay" = true
       AND ps."checkDate"::date = :date
       AND g."vendor" IS NOT NULL
     GROUP BY g."vendor", g."name", g."memorySize", g."interface"`,
    {
      replacements: { date: dateStr },
      type: "SELECT" as any
    }
  );

  const supplyByKey = new Map<string, { totalSupply: number; totalLeased: number }>();
  for (const row of supplyData) {
    const key = `${row.vendor}-${row.model}-${row.interface ?? ""}-${row.ram ?? ""}`;
    supplyByKey.set(key, {
      totalSupply: parseInt(row.total_supply) || 0,
      totalLeased: parseInt(row.total_leased) || 0
    });
  }

  // Group bids by GPU model
  const bidsByGpu = Map.groupBy(gpuBids, b => `${b.vendor}-${b.model}-${b.interface}-${b.ram}`);

  // Collect all GPU keys (from both bids and supply)
  const allKeys = new Set([...bidsByGpu.keys(), ...supplyByKey.keys()]);

  const rows: any[] = [];

  for (const key of allKeys) {
    const bids = bidsByGpu.get(key) ?? [];
    const supply = supplyByKey.get(key);
    if (bids.length === 0 && !supply) continue;

    const sample = bids[0] ?? parseGpuKey(key);

    const usdPrices = bids.map(b => b.hourlyPriceUsd).sort((a, b) => a - b);
    const uaktPrices = bids.map(b => b.hourlyPriceUakt).sort((a, b) => a - b);
    const uniqueProviders = new Set(bids.map(b => b.provider));

    rows.push({
      date: dateStr,
      vendor: sample.vendor,
      model: sample.model,
      interface: sample.interface || null,
      ram: sample.ram || null,
      minPriceUsd: usdPrices.length > 0 ? usdPrices[0] : null,
      maxPriceUsd: usdPrices.length > 0 ? usdPrices[usdPrices.length - 1] : null,
      avgPriceUsd: usdPrices.length > 0 ? usdPrices.reduce((a, b) => a + b, 0) / usdPrices.length : null,
      medianPriceUsd: usdPrices.length > 0 ? computeMedian(usdPrices) : null,
      minPriceUakt: uaktPrices.length > 0 ? uaktPrices[0] : null,
      maxPriceUakt: uaktPrices.length > 0 ? uaktPrices[uaktPrices.length - 1] : null,
      avgPriceUakt: uaktPrices.length > 0 ? uaktPrices.reduce((a, b) => a + b, 0) / uaktPrices.length : null,
      medianPriceUakt: uaktPrices.length > 0 ? computeMedian(uaktPrices) : null,
      bidCount: bids.length,
      providerCount: uniqueProviders.size,
      totalSupply: supply?.totalSupply ?? 0,
      totalLeased: supply?.totalLeased ?? 0
    });
  }

  if (rows.length > 0) {
    await GpuPriceHistory.bulkCreate(rows, {
      updateOnDuplicate: [
        "minPriceUsd",
        "maxPriceUsd",
        "avgPriceUsd",
        "medianPriceUsd",
        "minPriceUakt",
        "maxPriceUakt",
        "avgPriceUakt",
        "medianPriceUakt",
        "bidCount",
        "providerCount",
        "totalSupply",
        "totalLeased"
      ]
    });
    console.log(`GPU Price History: inserted ${rows.length} rows for ${dateStr}.`);
  } else {
    console.log(`GPU Price History: no GPU data for ${dateStr}.`);
  }
}

function parseGpuKey(key: string): { vendor: string; model: string; interface: string; ram: string } {
  const [vendor, model, iface, ram] = key.split("-");
  return { vendor: vendor ?? "", model: model ?? "", interface: iface ?? "", ram: ram ?? "" };
}

function computeMedian(sorted: number[]): number {
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 !== 0 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}
