import pack from "../../packs/gcp.json" with { type: "json" };
import type { Pack } from "../core/pack-schema";

/** The `gcp` pack: Google Cloud serverless, messaging, data, web and network types. */
const gcpPack = pack as unknown as Pack;
export default gcpPack;
