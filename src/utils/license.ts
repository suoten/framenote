export interface LicenseVerifyResult {
  valid: boolean;
  message: string;
}

// Replace with your real Gumroad or Lemon Squeezy checkout URL once published
export const CHECKOUT_URL = 'https://gumroad.com';

// Replace with your real Gumroad product_id once published (Lemon Squeezy works without product_id)
const GUMROAD_PRODUCT_ID = '';

export async function verifyLicenseKey(rawKey: string): Promise<LicenseVerifyResult> {
  const key = rawKey.trim();
  if (!key) {
    return { valid: false, message: 'Please enter a license key.' };
  }

  // Local test key for development & demo
  if (key === 'FRAMENOTE-DEV-PRO') {
    return { valid: true, message: 'Pro unlocked (Dev test key).' };
  }

  // 1. Try Lemon Squeezy license validation
  try {
    const lsRes = await fetch('https://api.lemonsqueezy.com/v1/licenses/validate', {
      method: 'POST',
      headers: {
        Accept: 'application/json',
        'Content-Type': 'application/x-www-form-urlencoded',
      },
      body: new URLSearchParams({ license_key: key }),
    });
    if (lsRes.ok) {
      const lsData = (await lsRes.json()) as { valid?: boolean; error?: string };
      if (lsData.valid) {
        return { valid: true, message: 'Pro license activated via Lemon Squeezy!' };
      }
    }
  } catch {
    // Fallback to Gumroad if configured
  }

  // 2. Try Gumroad license verification if product ID is configured
  if (GUMROAD_PRODUCT_ID) {
    try {
      const grRes = await fetch('https://api.gumroad.com/v2/licenses/verify', {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({
          product_id: GUMROAD_PRODUCT_ID,
          license_key: key,
          increment_uses_count: 'false',
        }),
      });
      const grData = (await grRes.json()) as { success?: boolean; message?: string };
      if (grData.success) {
        return { valid: true, message: 'Pro license activated via Gumroad!' };
      }
      return { valid: false, message: grData.message || 'Invalid Gumroad license key.' };
    } catch {
      return { valid: false, message: 'Network error while verifying license.' };
    }
  }

  return {
    valid: false,
    message: 'Invalid license key. (For local testing, use FRAMENOTE-DEV-PRO)',
  };
}
