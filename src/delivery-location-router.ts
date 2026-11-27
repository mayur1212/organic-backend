import { Router } from "express";
import { z } from "zod";

export const deliveryLocationRouter = Router();

const coordinates = z.object({
  lat: z.number().min(-90).max(90),
  lng: z.number().min(-180).max(180),
});

type GeoapifyAddress = Partial<Record<
  "formatted" | "country_code" | "suburb" | "district" | "city" | "county" | "state" | "postcode",
  string
>>;

deliveryLocationRouter.post("/delivery-location/reverse", async (req, res) => {
  res.set("Cache-Control", "no-store");
  const point = coordinates.safeParse(req.body);
  if (!point.success) {
    return res.status(400).json({ success: false, message: "Invalid coordinates." });
  }

  const apiKey = process.env.GEOAPIFY_API_KEY || process.env.NEXT_PUBLIC_GEOAPIFY_API_KEY;
  if (!apiKey) {
    return res.status(503).json({ success: false, message: "Address lookup is unavailable." });
  }

  const { lat, lng } = point.data;
  const url = new URL("https://api.geoapify.com/v1/geocode/reverse");
  url.search = new URLSearchParams({
    lat: String(lat), lon: String(lng), format: "json", limit: "1", apiKey,
  }).toString();

  try {
    const response = await fetch(url, { signal: AbortSignal.timeout(5000) });
    if (!response.ok) {
      return res.status(502).json({ success: false, message: "Address lookup is unavailable." });
    }

    const { results } = await response.json() as { results: GeoapifyAddress[] };
    const place = results[0];
    const address = place?.formatted?.trim();
    if (place?.country_code?.toLowerCase() !== "in" || !address) {
      return res.json({ success: true, location: null });
    }

    const label = place.city || place.county || place.state || place.suburb || place.district || place.postcode || address;
    return res.json({ success: true, location: { label, address, point: point.data } });
  } catch {
    return res.status(502).json({ success: false, message: "Address lookup is unavailable." });
  }
});
