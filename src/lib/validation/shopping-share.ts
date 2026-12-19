import { z } from "zod";

/** M4 AP9: Share-Link nur aktivieren/deaktivieren (Nur-Lese). */
export const shareToggleSchema = z.object({
  enabled: z.boolean(),
});

export type ShareToggleInput = z.infer<typeof shareToggleSchema>;
