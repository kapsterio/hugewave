import { defineConfig } from "cf/config";

export default defineConfig({
  worker: {
    name: "hugewave",
    compatibilityDate: "2026-12-27",
    domains: ["hugewave.videotools.vip"],
    observability: {
      enabled: true,
      traces: {
        enabled: true,
      },
    },
  },
});
