import { defineConfig } from "astro/config";
import {
  checkGroundedArchive,
  groundedInput,
} from "../../scripts/grounded-input.mjs";

checkGroundedArchive();
export default defineConfig({ vite: { plugins: [groundedInput] } });
