import { singleton } from "tsyringe";

import type { GpuAnalyticsQuery, GpuBreakdownQuery, GpuGeographyQuery, GpuPriceHistoryQuery } from "@src/gpu/http-schemas/gpu.schema";
import { GpuService } from "@src/gpu/services/gpu.service";
import { GpuPriceService } from "@src/gpu/services/gpu-price/gpu-price.service";

@singleton()
export class GpuController {
  constructor(
    private readonly gpuService: GpuService,
    private readonly gpuPriceService: GpuPriceService
  ) {}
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
    return await this.gpuService.getGpuList({ vendor, model, memorySize, providerAddress, providerHostUri });
  }

  async getGpuModels() {
    return await this.gpuService.getGpuModels();
  }

  async getGpuBreakdown(query: GpuBreakdownQuery) {
    return await this.gpuService.getGpuBreakdown(query);
  }

  async getGpuPrices(debug: boolean) {
    return await this.gpuPriceService.getGpuPrices(debug);
  }

  async getGpuPriceHistory(query: GpuPriceHistoryQuery) {
    return await this.gpuService.getGpuPriceHistory(query);
  }

  async getUnfulfilledDemand(query: GpuAnalyticsQuery) {
    return await this.gpuService.getUnfulfilledDemand(query);
  }

  async getBidConversion(query: GpuAnalyticsQuery) {
    return await this.gpuService.getBidConversion(query);
  }

  async getLeaseChurn(query: GpuAnalyticsQuery) {
    return await this.gpuService.getLeaseChurn(query);
  }

  async getGpuGeography(query: GpuGeographyQuery) {
    return await this.gpuService.getGpuGeography(query);
  }
}
