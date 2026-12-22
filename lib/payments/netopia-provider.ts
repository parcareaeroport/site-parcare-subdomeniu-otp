import type { MobileBookingPayload, MobileBookingContext } from "@/lib/mobile-booking-mapper"
import type { NetopiaPaymentMethod } from "@/lib/mobile-netopia-types"
import { recordPaymentAuditEvent } from "@/lib/payments/payment-audit"
import { db, doc, setDoc, serverTimestamp } from "@/lib/server-firestore"

const NETOPIA_SANDBOX_URL = "https://secure.sandbox.netopia-payments.com"
const NETOPIA_LIVE_URL = "https://secure.mobilpay.ro/pay"

export type NetopiaPaymentSessionOptions = {
  saveCard?: boolean
  selectedPaymentToken?: string
  paymentMethod?: NetopiaPaymentMethod
  realAmount?: number
  chargedAmount?: number
  paymentTestMode?: boolean
  paymentType?: "booking_create" | "booking_modification_difference"
  pendingPaymentExtra?: Record<string, unknown>
  description?: string
}

export type NetopiaPaymentSessionResult = {
  paymentUrl?: string
  authenticationUrl?: string
  ntpID?: string
  orderId: string
  status: "pending" | "requires_action" | "paid" | "failed"
  realAmount: number
  chargedAmount: number
  paymentTestMode: boolean
}

export const NETOPIA_UNAVAILABLE_MESSAGE =
  "Procesatorul de plăți nu răspunde momentan. Te rugăm să încerci din nou în câteva minute."

const NETOPIA_BODY_PREVIEW_LENGTH = 500

export class NetopiaInvalidResponseError extends Error {
  readonly httpStatus: number
  readonly contentType: string | null
  readonly bodyPreview: string

  constructor(httpStatus: number, contentType: string | null, bodyPreview: string) {
    super(NETOPIA_UNAVAILABLE_MESSAGE)
    this.name = "NetopiaInvalidResponseError"
    this.httpStatus = httpStatus
    this.contentType = contentType
    this.bodyPreview = bodyPreview
  }
}

/**
 * Reads a NETOPIA response as text and parses it as JSON. When NETOPIA answers
 * with something that is not JSON (an HTML error/maintenance/WAF page), logs the
 * HTTP status, content type and the start of the body, then throws a
 * NetopiaInvalidResponseError whose message is safe to show to users.
 */
async function readNetopiaJson(
  response: Response,
  context: { endpoint: string; orderId?: string; ntpID?: string; baseUrl: string }
): Promise<any> {
  const contentType = response.headers.get("content-type")
  const rawBody = await response.text()

  try {
    return JSON.parse(rawBody)
  } catch {
    const bodyPreview = rawBody.slice(0, NETOPIA_BODY_PREVIEW_LENGTH)
    console.error("[netopia-provider] Non-JSON response from Netopia", {
      ...context,
      httpStatus: response.status,
      ok: response.ok,
      contentType,
      bodyLength: rawBody.length,
      bodyPreview,
    })
    throw new NetopiaInvalidResponseError(response.status, contentType, bodyPreview)
  }
}

function sanitizeFirestoreValue<T>(value: T): T {
  if (Array.isArray(value)) {
    return value
      .map((item) => sanitizeFirestoreValue(item))
      .filter((item) => item !== undefined) as T
  }

  if (value && typeof value === "object") {
    const entries = Object.entries(value as Record<string, unknown>)
      .filter(([, entryValue]) => entryValue !== undefined)
      .map(([key, entryValue]) => [key, sanitizeFirestoreValue(entryValue)])

    return Object.fromEntries(entries) as T
  }

  return value
}

function getNetopiaConfig() {
  const apiKey = process.env.NETOPIA_API_KEY
  const posSignature = process.env.NETOPIA_POS_SIGNATURE
  const isLive = process.env.NETOPIA_IS_LIVE === "true"
  const appUrl = process.env.NEXT_PUBLIC_APP_URL || "https://rezervari.otp-parking.ro"
  const notifyUrl = `${appUrl.replace(/\/$/, "")}/api/mobile/payments/netopia/ipn`
  const redirectUrl = `${appUrl.replace(/\/$/, "")}/api/mobile/payments/netopia/redirect`

  return { apiKey, posSignature, isLive, notifyUrl, redirectUrl }
}

export async function createMobileNetopiaPaymentSession(
  payload: MobileBookingPayload,
  ctx: MobileBookingContext,
  amount: number,
  orderId: string,
  options?: NetopiaPaymentSessionOptions
): Promise<NetopiaPaymentSessionResult> {
  const { apiKey, posSignature, isLive, notifyUrl, redirectUrl } = getNetopiaConfig()
  const realAmount = options?.realAmount ?? amount
  const chargedAmount = options?.chargedAmount ?? amount
  const paymentTestMode = !!options?.paymentTestMode
  const paymentType = options?.paymentType || "booking_create"
  console.info("[netopia-provider] Config resolved", {
    hasApiKey: !!apiKey,
    hasPosSignature: !!posSignature,
    isLive,
    notifyUrl,
    redirectUrl,
    orderId,
    userId: ctx.userId,
    isGuest: !!ctx.isGuest,
    amount: chargedAmount,
    realAmount,
    paymentTestMode,
  })

  if (!apiKey || !posSignature) {
    console.error("[netopia-provider] Missing configuration", {
      hasApiKey: !!apiKey,
      hasPosSignature: !!posSignature,
      isLive,
      orderId,
    })
    await recordPaymentAuditEvent(orderId, "netopia_session_failed", {
      status: "failed",
      message: "Netopia configuration missing",
      provider: "netopia",
      orderId,
      userId: ctx.userId,
      paymentTestMode,
      realAmount,
      chargedAmount,
    })
    throw new Error(
      "Netopia is not configured. Set NETOPIA_API_KEY and NETOPIA_POS_SIGNATURE environment variables."
    )
  }

  const baseUrl = isLive ? NETOPIA_LIVE_URL : NETOPIA_SANDBOX_URL
  console.info("[netopia-provider] Preparing Netopia request", {
    baseUrl,
    orderId,
    amount: chargedAmount,
    realAmount,
    paymentTestMode,
  })

  const requestBody = {
    config: {
      emailTemplate: "default",
      notifyUrl,
      redirectUrl: `${redirectUrl}?orderId=${encodeURIComponent(orderId)}`,
      language: "ro",
    },
    payment: {
      options: { installments: 0, bonus: 0 },
      instrument: null,
      data: {},
    },
    order: {
      ntpID: "",
      posSignature,
      dateTime: new Date().toISOString(),
      orderID: orderId,
      description: options?.description || `Rezervare parcare OTP Parking – ${payload.startDate} → ${payload.endDate}`,
      amount: chargedAmount,
      currency: "RON",
      billing: {
        email: payload.email || "client@otpparking.ro",
        phone: payload.phone || "",
        firstName: payload.firstName || "Client",
        lastName: payload.lastName || "",
        city: payload.city || "București",
        country: 642,
        countryName: "Romania",
        state: payload.county || "București",
        postalCode: payload.postalCode || "000000",
        details: payload.address || "",
      },
      products: [
        {
          name: `Parcare OTP Parking ${payload.days || 1} zi${(payload.days || 1) > 1 ? "le" : ""}`,
          code: orderId,
          category: "Parcare",
          price: chargedAmount,
          vat: 19,
        },
      ],
      installments: { selected: 0, available: [0] },
      data: {},
    },
  }

  const response = await fetch(`${baseUrl}/payment/card/start`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: apiKey,
    },
    body: JSON.stringify(requestBody),
  })

  let result: any
  try {
    result = await readNetopiaJson(response, {
      endpoint: "payment/card/start",
      orderId,
      baseUrl,
    })
  } catch (error) {
    if (error instanceof NetopiaInvalidResponseError) {
      await recordPaymentAuditEvent(orderId, "netopia_session_failed", {
        status: "failed",
        message: "Netopia returned a non-JSON response",
        provider: "netopia",
        orderId,
        userId: ctx.userId,
        paymentTestMode,
        realAmount,
        chargedAmount,
        extra: {
          httpStatus: error.httpStatus,
          contentType: error.contentType,
          bodyPreview: error.bodyPreview,
        },
      })
    }
    throw error
  }
  console.info("[netopia-provider] Netopia response received", {
    orderId,
    httpStatus: response.status,
    ok: response.ok,
      resultCode: result?.code,
      paymentTestMode,
      realAmount,
      chargedAmount,
      hasPaymentUrl:
      !!result?.data?.payment?.paymentURL ||
      !!result?.data?.paymentURL ||
      !!result?.data?.customerAction?.url ||
      !!result?.paymentURL ||
      !!result?.customerAction?.url,
  })

  if (!response.ok || (result.code && result.code !== 200 && result.code !== 100 && result.code !== 101)) {
    const errorMsg =
      result?.data?.error?.message ||
      result?.message ||
      `NETOPIA returned status ${response.status}`
    console.error("[netopia-provider] Netopia returned an error", {
      orderId,
      httpStatus: response.status,
      ok: response.ok,
      resultCode: result?.code,
      errorMsg,
    })
    await recordPaymentAuditEvent(orderId, "netopia_session_failed", {
      status: "failed",
      message: `Netopia returned error: ${errorMsg}`,
      provider: "netopia",
      orderId,
      userId: ctx.userId,
      paymentTestMode,
      realAmount,
      chargedAmount,
      extra: {
        httpStatus: response.status,
        resultCode: result?.code,
      },
    })
    throw new Error(`Netopia error: ${errorMsg}`)
  }

  const paymentData = result.data || result
  const paymentUrl =
    paymentData?.payment?.paymentURL ||
    paymentData?.paymentURL ||
    paymentData?.customerAction?.url
  const ntpID =
    paymentData?.payment?.ntpID?.toString() ||
    paymentData?.ntpID?.toString() ||
    ""
  const bookingPayloadForStorage = sanitizeFirestoreValue({
    ...payload,
    postalCode: payload.postalCode || "000000",
  })

  await setDoc(doc(db, "pendingPayments", orderId), {
    ...(options?.pendingPaymentExtra ? sanitizeFirestoreValue(options.pendingPaymentExtra) : {}),
    orderId,
    ntpID,
    userId: ctx.userId,
    isGuest: !!ctx.isGuest,
    amount: chargedAmount,
    realAmount,
    chargedAmount,
    currency: "RON",
    status: "pending",
    provider: "netopia",
    paymentProvider: "netopia",
    paymentType,
    paymentTestMode,
    bookingPayload: bookingPayloadForStorage,
    loyaltyFreeDayApplied: !!ctx.loyaltyFreeDayApplied,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  })
  console.info("[netopia-provider] Pending payment persisted", {
    orderId,
    ntpID,
    status: "pending",
    realAmount,
    chargedAmount,
    paymentTestMode,
  })
  await recordPaymentAuditEvent(orderId, "netopia_session_created", {
    status: "success",
    message: "Netopia payment session persisted",
    provider: "netopia",
    orderId,
    userId: ctx.userId,
    paymentTestMode,
    realAmount,
    chargedAmount,
    extra: {
      ntpID,
      hasPaymentUrl: !!paymentUrl,
    },
  })

  return {
    paymentUrl: paymentUrl || undefined,
    ntpID: ntpID || undefined,
    orderId,
    status: paymentUrl ? "requires_action" : "pending",
    realAmount,
    chargedAmount,
    paymentTestMode,
  }
}

export async function getNetopiaPaymentStatus(ntpID: string) {
  const { apiKey, isLive } = getNetopiaConfig()
  if (!apiKey) throw new Error("NETOPIA_API_KEY not configured")

  const baseUrl = isLive ? NETOPIA_LIVE_URL : NETOPIA_SANDBOX_URL

  const response = await fetch(`${baseUrl}/payment/card/status`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: apiKey,
    },
    body: JSON.stringify({ ntpID }),
  })

  return readNetopiaJson(response, {
    endpoint: "payment/card/status",
    ntpID,
    baseUrl,
  })
}
