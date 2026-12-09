import { createServerFn } from "@tanstack/react-start";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import {
  FieldPhotoReceiptSchema,
  FieldPhotoVerificationInput,
  fieldPhotoVerificationForActor,
} from "./field-photo-upload";
import type {
  RequestClient,
  PhotoVerificationRpcClient,
} from "@/services/field-photo-verification.server";

export const verifyFieldPhoto = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((raw: unknown) => FieldPhotoVerificationInput.parse(raw))
  .handler(async ({ data, context }) => {
    const input = fieldPhotoVerificationForActor(data, context.userId);
    if (process.env.FIELD_PHOTO_VERIFICATION_EDGE === "true") {
      const { data: receipt, error } = await context.supabase.functions.invoke(
        "verify-field-photo",
        {
          body: { ...input, expectedActorId: context.userId },
        },
      );
      if (error)
        throw new Error("Originalen kunne ikke verificeres. Behold billedet og prøv igen.");
      return FieldPhotoReceiptSchema.parse(receipt);
    }
    const { executeVerifyFieldPhoto } = await import("@/services/field-photo-verification.server");
    return executeVerifyFieldPhoto(
      input,
      context.userId,
      context.supabase as unknown as RequestClient,
      {
        writer: async () =>
          (await import("@/integrations/supabase/client.server"))
            .supabaseAdmin as unknown as PhotoVerificationRpcClient,
      },
    );
  });
