import { Router } from "express";
import { reverseDeliveryLocation } from "../controllers/delivery-location-controller.js";

export const deliveryLocationRouter = Router();

deliveryLocationRouter.post("/delivery-location/reverse", reverseDeliveryLocation);
