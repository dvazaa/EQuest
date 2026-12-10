import express from 'express'
import { verifyAuthToken } from '../middleware/authMiddleware.js'
import { normalizeEmail } from '../utils/usersStore.js'
import { getAccountDataFromMysql } from '../utils/streakService.js'
import {
  PAYMENT_CATALOG,
  classifyMidtransStatus,
  createPaymentTransactionInMysql,
  fulfillVerifiedTransaction,
  getMidtransConfig,
  getTransactionByOrderId,
  isDevResetAllowed,
  isDevSimulatorAllowed,
  isMidtransTestNotificationOrderId,
  listUserTransactions,
  queryMidtransTransactionStatus,
  reconcilePendingTransactionsForUser,
  resetPremiumStatusForDevTesting,
  resolveCatalogItem,
  sanitizeTransactionForClient,
  updateTransactionNonFulfilledStatus,
  verifyMidtransMerchantId,
  verifyMidtransWebhookSignature,
} from '../utils/paymentService.js'

const router = express.Router()

// 1. Katalog harga resmi & konfigurasi mode pembayaran (tanpa membocorkan secret)
router.get('/catalog', (req, res) => {
  const midtransCfg = getMidtransConfig()
  return res.json({
    success: true,
    isProduction: midtransCfg.isProduction,
    hasMidtransSandbox: midtransCfg.hasValidKeys && !midtransCfg.isProduction,
    allowDevReset: isDevResetAllowed(),
    allowDevSimulator: isDevSimulatorAllowed(),
    catalog: PAYMENT_CATALOG,
  })
})

// 2. Status Premium otoritatif & riwayat transaksi MySQL milik akun yang sedang login
// Sekaligus merekonsiliasi transaksi pending Midtrans (kecuali ?sync=0) agar Riwayat selalu sinkron!
router.get('/status', verifyAuthToken, async (req, res) => {
  try {
    const authEmail = normalizeEmail(req.auth?.email)
    const shouldReconcile = String(req.query?.sync ?? '1') !== '0'
    let reconciliation = { checked: 0, updated: 0, fulfilled: 0 }

    if (shouldReconcile) {
      reconciliation = await reconcilePendingTransactionsForUser(authEmail, { maxToCheck: 10 }).catch(
        (recErr) => {
          console.warn('Reconcile pending Midtrans warning:', recErr?.message || recErr)
          return { checked: 0, updated: 0, fulfilled: 0 }
        }
      )
    }

    const accData = await getAccountDataFromMysql(authEmail)
    const transactions = await listUserTransactions(authEmail, 30)
    const latestPending =
      transactions.find((t) => !t.fulfilled && t.transactionStatus === 'pending') || null

    res.set('Cache-Control', 'no-store')
    return res.json({
      success: true,
      allowDevReset: isDevResetAllowed(),
      allowDevSimulator: isDevSimulatorAllowed(),
      reconciliation,
      premium: accData?.premiumInfo || { isPremium: false, premiumPlan: 'free' },
      stats: accData?.data?.stats || null,
      latestPendingTransaction: latestPending,
      transactions,
    })
  } catch (err) {
    console.error('Payment status DB error:', err.message)
    return res.status(500).json({
      success: false,
      message: 'Gagal mengambil status pembayaran dari basis data MySQL.',
    })
  }
})

// 2B. Endpoint khusus daftar riwayat transaksi Midtrans milik pengguna yang sedang login
router.get('/transactions', verifyAuthToken, async (req, res) => {
  try {
    const authEmail = normalizeEmail(req.auth?.email)
    const transactions = await listUserTransactions(authEmail, 50)
    return res.json({
      success: true,
      transactions,
    })
  } catch (err) {
    console.error('List transactions DB error:', err.message)
    return res.status(500).json({
      success: false,
      message: 'Gagal memuat riwayat transaksi dari MySQL.',
    })
  }
})

// 3. Pembuatan Transaksi di MySQL & Midtrans Sandbox Snap Token (Wajib JWT & Harga Ditentukan Server)
router.post('/midtrans-token', verifyAuthToken, async (req, res) => {
  try {
    const authEmail = normalizeEmail(req.auth?.email)
    const authName = String(req.auth?.name || authEmail.split('@')[0] || 'Pelajar EQuest').trim()
    const authUserId = req.auth?.id

    const requestedId = req.body?.itemId || req.body?.planId
    const requestedType = req.body?.itemType ? String(req.body.itemType).trim() : ''
    const paymentChannel = String(req.body?.paymentChannel || 'Midtrans Snap').trim()
    const forceDevSimulator = req.body?.useDevSimulator === true

    const resolved = resolveCatalogItem(requestedId, requestedType)
    if (!resolved.valid) {
      return res.status(400).json({
        success: false,
        code: resolved.code,
        message: resolved.message,
      })
    }

    const catalogItem = resolved.item
    const grossAmount = catalogItem.grossAmount
    const randomSuffix = Math.floor(1000 + Math.random() * 9000)
    const orderId = `EQ-MID-${Date.now()}-${randomSuffix}`

    const midtransCfg = getMidtransConfig()

    if (forceDevSimulator && !isDevSimulatorAllowed()) {
      return res.status(403).json({
        success: false,
        code: 'DEV_SIMULATOR_FORBIDDEN',
        message: 'Simulator pembayaran lokal tidak diizinkan di luar mode development/testing.',
      })
    }

    if (midtransCfg.hasValidKeys && !forceDevSimulator) {
      try {
        const authHeader = Buffer.from(`${midtransCfg.serverKey}:`).toString('base64')
        const midtransResp = await fetch(midtransCfg.snapApiUrl, {
          method: 'POST',
          headers: {
            Accept: 'application/json',
            'Content-Type': 'application/json',
            Authorization: `Basic ${authHeader}`,
          },
          body: JSON.stringify({
            transaction_details: {
              order_id: orderId,
              gross_amount: grossAmount,
            },
            item_details: [
              {
                id: catalogItem.id,
                price: grossAmount,
                quantity: 1,
                name: catalogItem.name,
              },
            ],
            customer_details: {
              first_name: authName,
              email: authEmail,
            },
            custom_field1: paymentChannel,
            custom_field2: catalogItem.itemType,
          }),
        })

        const data = await midtransResp.json().catch(() => ({}))
        if (midtransResp.ok && data?.token) {
          const providerName = midtransCfg.isProduction
            ? 'midtrans_production'
            : 'midtrans_sandbox'

          await createPaymentTransactionInMysql({
            orderId,
            userId: authUserId,
            userEmail: authEmail,
            userName: authName,
            itemId: catalogItem.id,
            itemType: catalogItem.itemType,
            itemName: catalogItem.name,
            grossAmount,
            bonusTickets: catalogItem.bonusTickets,
            bonusXp: catalogItem.bonusXp,
            durationDays: catalogItem.durationDays,
            requestedChannel: paymentChannel,
            provider: providerName,
            snapToken: data.token,
            redirectUrl: data.redirect_url || null,
            initialNote: 'Snap token Midtrans Sandbox berhasil dibuat dan dicatat ke MySQL.',
          })

          return res.json({
            success: true,
            mode: 'midtrans_live_snap',
            provider: providerName,
            snapToken: data.token,
            redirectUrl: data.redirect_url || null,
            clientKey: midtransCfg.clientKey,
            isProduction: midtransCfg.isProduction,
            orderId,
            grossAmount,
            item: catalogItem,
          })
        }

        console.warn('Midtrans Snap API gagal membuat token:', data)
        if (!isDevSimulatorAllowed()) {
          return res.status(502).json({
            success: false,
            code: 'MIDTRANS_SNAP_ERROR',
            message: 'Gagal membuat sesi pembayaran Midtrans. Silakan coba beberapa saat lagi.',
          })
        }
      } catch (err) {
        console.warn('Koneksi Midtrans Snap API gagal:', err.message)
        if (!isDevSimulatorAllowed()) {
          return res.status(502).json({
            success: false,
            code: 'MIDTRANS_UNREACHABLE',
            message: 'Layanan pembayaran Midtrans sedang tidak dapat dihubungi.',
          })
        }
      }
    }

    if (!isDevSimulatorAllowed()) {
      return res.status(503).json({
        success: false,
        code: 'PAYMENT_GATEWAY_UNAVAILABLE',
        message: 'Konfigurasi Midtrans belum tersedia di server.',
      })
    }

    await createPaymentTransactionInMysql({
      orderId,
      userId: authUserId,
      userEmail: authEmail,
      userName: authName,
      itemId: catalogItem.id,
      itemType: catalogItem.itemType,
      itemName: catalogItem.name,
      grossAmount,
      bonusTickets: catalogItem.bonusTickets,
      bonusXp: catalogItem.bonusXp,
      durationDays: catalogItem.durationDays,
      requestedChannel: paymentChannel,
      provider: 'dev_simulator',
      snapToken: `SNAP-SIM-${orderId}`,
      paymentType: 'dev_simulator',
      initialNote: 'Tagihan simulator development dibuat di MySQL.',
    })

    return res.json({
      success: true,
      mode: 'midtrans_sandbox_simulator',
      provider: 'dev_simulator',
      snapToken: `SNAP-SIM-${orderId}`,
      orderId,
      grossAmount,
      item: catalogItem,
      merchantName: 'EQuest Edu Indonesia (Mode Dev)',
    })
  } catch (err) {
    console.error('Create payment error:', err.message)
    return res.status(500).json({
      success: false,
      message: 'Terjadi kesalahan pada server saat menyiapkan transaksi.',
    })
  }
})

// 4. Verifikasi Status Transaksi ke Midtrans Sandbox oleh Backend
router.post('/verify-status', verifyAuthToken, async (req, res) => {
  try {
    const authEmail = normalizeEmail(req.auth?.email)
    const orderId = String(req.body?.orderId || '').trim()
    if (!orderId) {
      return res.status(400).json({
        success: false,
        code: 'MISSING_ORDER_ID',
        message: 'Order ID wajib disertakan untuk verifikasi pembayaran.',
      })
    }

    const tx = await getTransactionByOrderId(orderId)
    if (!tx) {
      return res.status(404).json({
        success: false,
        code: 'TRANSACTION_NOT_FOUND',
        message: 'Data transaksi tidak ditemukan di database MySQL.',
      })
    }

    if (normalizeEmail(tx.userEmail) !== authEmail) {
      return res.status(403).json({
        success: false,
        code: 'FORBIDDEN_TRANSACTION_OWNER',
        message: 'Akses ditolak: Transaksi ini terhubung dengan akun pengguna lain.',
      })
    }

    if (tx.fulfilled) {
      const fulfilledResult = await fulfillVerifiedTransaction(orderId, {
        source: 'idempotent_read',
      })
      const freshTransactions = await listUserTransactions(authEmail, 30)
      return res.json({
        ...fulfilledResult,
        transactions: freshTransactions,
      })
    }

    if (tx.provider === 'dev_simulator') {
      return res.json({
        success: true,
        paymentState: tx.transactionStatus === 'settlement' ? 'paid' : 'pending',
        alreadyFulfilled: Boolean(tx.fulfilled),
        orderId,
        transaction: sanitizeTransactionForClient(tx),
        message: 'Transaksi simulator masih menunggu penyelesaian verifikasi.',
      })
    }

    const midtransCheck = await queryMidtransTransactionStatus(orderId)
    if (!midtransCheck.ok) {
      return res.status(200).json({
        success: false,
        paymentState: 'unverified',
        code: midtransCheck.code,
        orderId,
        transaction: sanitizeTransactionForClient(tx),
        message: midtransCheck.message,
      })
    }

    const midtransData = midtransCheck.data || {}
    if (String(midtransData.status_code || '') !== '404' && midtransData.order_id) {
      if (String(midtransData.order_id) !== orderId) {
        return res.status(400).json({
          success: false,
          code: 'ORDER_ID_MISMATCH',
          message: 'Order ID dari Midtrans tidak cocok dengan transaksi.',
        })
      }
      const returnedAmount = Math.round(Number(midtransData.gross_amount))
      if (!Number.isFinite(returnedAmount) || returnedAmount !== tx.grossAmount) {
        return res.status(400).json({
          success: false,
          code: 'GROSS_AMOUNT_MISMATCH',
          message: 'Nominal pembayaran pada Midtrans tidak sesuai dengan harga resmi paket.',
        })
      }
    }

    const verdict = classifyMidtransStatus(midtransData)
    if (verdict.shouldFulfill) {
      const fulfilled = await fulfillVerifiedTransaction(orderId, {
        source: 'midtrans_status_api',
        rawStatus: midtransData.transaction_status,
        fraudStatus: midtransData.fraud_status,
        paymentType: midtransData.payment_type,
        midtransTransactionId: midtransData.transaction_id,
        statusCode: midtransData.status_code,
      })
      const freshTransactions = await listUserTransactions(authEmail, 30)
      return res.json({
        ...fulfilled,
        transactions: freshTransactions,
      })
    }

    const updatedTx = await updateTransactionNonFulfilledStatus(orderId, {
      normalizedStatus: verdict.normalizedStatus,
      fraudStatus: midtransData.fraud_status || null,
      paymentType: midtransData.payment_type || null,
      midtransTransactionId: midtransData.transaction_id || null,
      statusCode: midtransData.status_code || null,
      source: 'midtrans_status_api',
      reason: verdict.reason,
    })
    const freshTransactions = await listUserTransactions(authEmail, 30)

    return res.json({
      success: true,
      paymentState: verdict.paymentState,
      alreadyFulfilled: false,
      orderId,
      transactionStatus: verdict.normalizedStatus,
      transaction: sanitizeTransactionForClient(updatedTx),
      transactions: freshTransactions,
      message: verdict.reason,
    })
  } catch (err) {
    console.error('Verify payment status error:', err.message)
    return res.status(500).json({
      success: false,
      message: 'Terjadi kesalahan saat memverifikasi status pembayaran.',
    })
  }
})

// 5. Webhook / HTTP Notification Resmi Midtrans (Validasi SHA-512 Signature Key & Idempotensi MySQL)
// Mendukung /api/payment/midtrans-webhook dan alias /api/payment/notification
async function handleMidtransWebhookNotification(req, res) {
  const startedAt = Date.now()
  const body = req.body && typeof req.body === 'object' ? req.body : {}
  const orderId = String(body.order_id || '').trim()
  const statusCode = String(body.status_code || '').trim()
  const grossAmountRaw = String(body.gross_amount || '').trim()
  const signatureKey = String(body.signature_key || '').trim()
  const transactionStatus = String(body.transaction_status || '').trim()
  const fraudStatus = String(body.fraud_status || '').trim()
  const paymentType = String(body.payment_type || '').trim()
  const merchantId = String(body.merchant_id || '').trim()

  const logWebhook = (level, event, extra = {}) => {
    const payload = {
      event,
      route: req.path,
      orderId: orderId || null,
      transactionStatus: transactionStatus || null,
      fraudStatus: fraudStatus || null,
      statusCode: statusCode || null,
      grossAmount: grossAmountRaw || null,
      paymentType: paymentType || null,
      durationMs: Date.now() - startedAt,
      ...extra,
    }
    const line = `[Midtrans Webhook] ${JSON.stringify(payload)}`
    if (level === 'error') console.error(line)
    else if (level === 'warn') console.warn(line)
    else console.info(line)
  }

  try {
    if (!orderId || !statusCode || !grossAmountRaw || !signatureKey || !transactionStatus) {
      logWebhook('warn', 'REJECTED', { httpStatus: 400, code: 'INCOMPLETE_NOTIFICATION' })
      return res.status(400).json({
        received: false,
        code: 'INCOMPLETE_NOTIFICATION',
        message: 'Payload notifikasi Midtrans tidak lengkap.',
      })
    }

    const midtransCfg = getMidtransConfig()
    if (!midtransCfg.serverKey) {
      logWebhook('error', 'REJECTED', { httpStatus: 503, code: 'MIDTRANS_KEY_UNCONFIGURED' })
      return res.status(503).json({
        received: false,
        code: 'MIDTRANS_KEY_UNCONFIGURED',
        message: 'MIDTRANS_SERVER_KEY belum tersedia di server.',
      })
    }

    const isAuthentic = verifyMidtransWebhookSignature({
      orderId,
      statusCode,
      grossAmount: grossAmountRaw,
      signatureKey,
      serverKey: midtransCfg.serverKey,
      signatureSecretKey: midtransCfg.signatureSecretKey,
    })

    if (!isAuthentic) {
      // Fallback verifikasi resmi server-to-server ke Midtrans Core Status API
      // KHUSUS untuk order nyata yang terdaftar di MySQL (bukan test notification / order asing).
      // Payload webhook TIDAK dipercaya — keputusan hanya diambil dari respons langsung Midtrans API.
      if (!isMidtransTestNotificationOrderId(orderId)) {
        const existingTx = await getTransactionByOrderId(orderId)
        if (existingTx && existingTx.provider !== 'dev_simulator') {
          const coreCheck = await queryMidtransTransactionStatus(orderId)
          const coreData = coreCheck?.data || {}
          const coreOrderMatches =
            coreCheck?.ok &&
            String(coreData.status_code || '') !== '404' &&
            String(coreData.order_id || '') === orderId
          const coreGross = Math.round(Number(coreData.gross_amount))
          const coreAmountMatches = Number.isFinite(coreGross) && coreGross === existingTx.grossAmount

          if (coreOrderMatches && coreAmountMatches) {
            const coreVerdict = classifyMidtransStatus(coreData)
            logWebhook('warn', 'VERIFIED_VIA_STATUS_API_FALLBACK', {
              httpStatus: 200,
              hasSignatureSecretKey: Boolean(midtransCfg.signatureSecretKey),
              coreTransactionStatus: coreData.transaction_status || null,
              note: 'Signature webhook tidak cocok dengan MIDTRANS_SERVER_KEY; transaksi diverifikasi langsung via Midtrans Core Status API.',
            })

            if (coreVerdict.shouldFulfill) {
              const fulfilled = await fulfillVerifiedTransaction(orderId, {
                source: 'midtrans_webhook_status_api_verified',
                rawStatus: coreData.transaction_status,
                fraudStatus: coreData.fraud_status,
                paymentType: coreData.payment_type,
                midtransTransactionId: coreData.transaction_id,
                statusCode: coreData.status_code,
              })
              return res.status(200).json({
                received: true,
                success: true,
                orderId,
                paymentState: 'paid',
                alreadyFulfilled: Boolean(fulfilled.alreadyFulfilled),
                verifiedVia: 'midtrans_status_api',
              })
            }

            await updateTransactionNonFulfilledStatus(orderId, {
              normalizedStatus: coreVerdict.normalizedStatus,
              fraudStatus: coreData.fraud_status || null,
              paymentType: coreData.payment_type || null,
              midtransTransactionId: coreData.transaction_id || null,
              statusCode: coreData.status_code || null,
              source: 'midtrans_webhook_status_api_verified',
              reason: coreVerdict.reason,
            })

            return res.status(200).json({
              received: true,
              success: true,
              orderId,
              paymentState: coreVerdict.paymentState,
              transactionStatus: coreVerdict.normalizedStatus,
              alreadyFulfilled: false,
              verifiedVia: 'midtrans_status_api',
            })
          }
        }
      }

      logWebhook('warn', 'REJECTED', {
        httpStatus: 401,
        code: 'INVALID_MIDTRANS_SIGNATURE',
        isProductionMode: midtransCfg.isProduction,
        hasSignatureSecretKey: Boolean(midtransCfg.signatureSecretKey),
      })
      return res.status(401).json({
        received: false,
        code: 'INVALID_MIDTRANS_SIGNATURE',
        message: 'Signature key notifikasi Midtrans tidak valid.',
      })
    }

    if (!verifyMidtransMerchantId(merchantId)) {
      logWebhook('warn', 'REJECTED', {
        httpStatus: 401,
        code: 'INVALID_MIDTRANS_MERCHANT',
      })
      return res.status(401).json({
        received: false,
        code: 'INVALID_MIDTRANS_MERCHANT',
        message: 'Merchant ID notifikasi Midtrans tidak cocok.',
      })
    }

    // Penanganan resmi Test Notification dari Midtrans Dashboard (order_id berawalan payment_notif_test_)
    // Hanya diterima setelah signature SHA-512 valid, dan tidak pernah memberikan entitlement apa pun.
    if (isMidtransTestNotificationOrderId(orderId)) {
      logWebhook('info', 'TEST_NOTIFICATION_VERIFIED', { httpStatus: 200, testNotification: true })
      return res.status(200).json({
        received: true,
        success: true,
        testNotification: true,
        orderId,
        message: 'Midtrans test notification diterima dan terverifikasi.',
      })
    }

    const tx = await getTransactionByOrderId(orderId)
    if (!tx) {
      logWebhook('warn', 'REJECTED', {
        httpStatus: 404,
        code: 'TRANSACTION_NOT_FOUND',
      })
      return res.status(404).json({
        received: false,
        code: 'TRANSACTION_NOT_FOUND',
        message: 'Order ID tidak terdaftar pada basis data MySQL EQuest.',
      })
    }

    if (tx.provider === 'dev_simulator') {
      logWebhook('warn', 'REJECTED', {
        httpStatus: 400,
        code: 'INVALID_TRANSACTION_PROVIDER',
      })
      return res.status(400).json({
        received: false,
        code: 'INVALID_TRANSACTION_PROVIDER',
        message: 'Order simulator lokal tidak menerima webhook eksternal.',
      })
    }

    const parsedGross = Math.round(Number(grossAmountRaw))
    if (!Number.isFinite(parsedGross) || parsedGross !== tx.grossAmount) {
      logWebhook('warn', 'REJECTED', {
        httpStatus: 400,
        code: 'GROSS_AMOUNT_MISMATCH',
        expectedAmount: tx.grossAmount,
      })
      return res.status(400).json({
        received: false,
        code: 'GROSS_AMOUNT_MISMATCH',
        message: 'Nominal gross_amount tidak cocok dengan transaksi terdaftar.',
      })
    }

    const verdict = classifyMidtransStatus(body)
    if (verdict.shouldFulfill) {
      const fulfilled = await fulfillVerifiedTransaction(orderId, {
        source: 'midtrans_webhook',
        rawStatus: body.transaction_status,
        fraudStatus: body.fraud_status,
        paymentType: body.payment_type,
        midtransTransactionId: body.transaction_id,
        statusCode: body.status_code,
      })

      logWebhook('info', fulfilled.alreadyFulfilled ? 'DUPLICATE_IDEMPOTENT' : 'FULFILLED', {
        httpStatus: 200,
        paymentState: 'paid',
        alreadyFulfilled: Boolean(fulfilled.alreadyFulfilled),
      })

      return res.status(200).json({
        received: true,
        success: true,
        orderId,
        paymentState: 'paid',
        alreadyFulfilled: Boolean(fulfilled.alreadyFulfilled),
      })
    }

    await updateTransactionNonFulfilledStatus(orderId, {
      normalizedStatus: verdict.normalizedStatus,
      fraudStatus: body.fraud_status || null,
      paymentType: body.payment_type || null,
      midtransTransactionId: body.transaction_id || null,
      statusCode: body.status_code || null,
      source: 'midtrans_webhook',
      reason: verdict.reason,
    })

    logWebhook('info', 'STATUS_UPDATED', {
      httpStatus: 200,
      paymentState: verdict.paymentState,
      normalizedStatus: verdict.normalizedStatus,
    })

    return res.status(200).json({
      received: true,
      success: true,
      orderId,
      paymentState: verdict.paymentState,
      transactionStatus: verdict.normalizedStatus,
      alreadyFulfilled: false,
    })
  } catch (err) {
    logWebhook('error', 'INTERNAL_ERROR', {
      httpStatus: 500,
      errorCode: err?.code || null,
      errorMessage: err?.message || 'Unknown error',
    })
    return res.status(500).json({
      received: false,
      message: 'Gagal memproses webhook Midtrans.',
    })
  }
}

router.post('/midtrans-webhook', handleMidtransWebhookNotification)
router.post('/notification', handleMidtransWebhookNotification)

// 6. Penyelesaian Simulator Pembayaran KHUSUS Development/Demo
router.post('/dev-simulate-complete', verifyAuthToken, async (req, res) => {
  try {
    if (!isDevSimulatorAllowed()) {
      return res.status(403).json({
        success: false,
        code: 'DEV_SIMULATOR_FORBIDDEN',
        message: 'Simulator pembayaran dinonaktifkan di luar mode development/testing.',
      })
    }

    const authEmail = normalizeEmail(req.auth?.email)
    const orderId = String(req.body?.orderId || '').trim()
    const paymentMethodLabel = String(req.body?.paymentMethod || 'Simulator Development').trim()
    const payerInfo = String(req.body?.payerInfo || authEmail).trim()
    const simulatedStatus = String(req.body?.simulatedStatus || 'settlement')
      .trim()
      .toLowerCase()

    const tx = await getTransactionByOrderId(orderId)
    if (!tx) {
      return res.status(404).json({
        success: false,
        code: 'TRANSACTION_NOT_FOUND',
        message: 'Order simulator tidak ditemukan di MySQL.',
      })
    }

    if (normalizeEmail(tx.userEmail) !== authEmail) {
      return res.status(403).json({
        success: false,
        code: 'FORBIDDEN_TRANSACTION_OWNER',
        message: 'Transaksi ini bukan milik akun Anda.',
      })
    }

    if (tx.provider !== 'dev_simulator') {
      return res.status(400).json({
        success: false,
        code: 'CANNOT_SIMULATE_MIDTRANS_ORDER',
        message:
          'Transaksi Midtrans Sandbox asli wajib diverifikasi melalui Midtrans dan tidak dapat diaktifkan melalui simulator lokal.',
      })
    }

    const verdict = classifyMidtransStatus({
      status_code: simulatedStatus === 'settlement' ? '200' : '201',
      transaction_status: simulatedStatus,
      fraud_status: 'accept',
    })

    if (verdict.shouldFulfill) {
      const fulfilled = await fulfillVerifiedTransaction(orderId, {
        source: 'dev_simulator',
        rawStatus: 'settlement',
        fraudStatus: 'accept',
        paymentType: 'dev_simulator',
        paymentMethodLabel,
        payerInfo,
        statusCode: '200',
      })
      return res.json(fulfilled)
    }

    const updated = await updateTransactionNonFulfilledStatus(orderId, {
      normalizedStatus: verdict.normalizedStatus,
      source: 'dev_simulator',
      reason: verdict.reason,
    })
    return res.json({
      success: true,
      paymentState: verdict.paymentState,
      orderId,
      transactionStatus: verdict.normalizedStatus,
      transaction: sanitizeTransactionForClient(updated),
      message: verdict.reason,
    })
  } catch (err) {
    console.error('Dev simulate complete error:', err.message)
    return res.status(500).json({
      success: false,
      message: 'Terjadi kesalahan pada simulator pembayaran development.',
    })
  }
})

// 7. Reset Status Premium KHUSUS Development/Testing (Tanpa Menghapus Riwayat Transaksi MySQL)
router.post('/dev-reset-premium', verifyAuthToken, async (req, res) => {
  try {
    const result = await resetPremiumStatusForDevTesting(req.auth?.email)
    return res.status(result.httpStatus || 200).json(result)
  } catch (err) {
    console.error('Dev reset premium error:', err.message)
    return res.status(500).json({
      success: false,
      message: 'Gagal mereset status Premium pada basis data MySQL.',
    })
  }
})

export default router
