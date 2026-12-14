import path from "node:path";
export default {
  resolve: { alias: { "@": path.resolve("src") } },
  test: { include: ["proposals/n04-r08/bridge.check.mjs"], testTimeout: 30000 },
};
