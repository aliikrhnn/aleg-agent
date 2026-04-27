/**
 * ALEG PRINTER AGENT
 *
 * Kafedeki Windows PC'de arka planda çalışır:
 * 1. Supabase print_jobs'a bağlanır (realtime)
 * 2. Yeni "pending" job gelince:
 *    - İşin yazıcısı network mi? → Kendisi işler
 *    - İşin yazıcısı bluetooth mu? → Atla (tarayıcı halleder)
 * 3. ESC/POS byte'larını TCP:9100 üzerinden yazıcıya gönderir
 * 4. Her 30 saniyede heartbeat atar (panelde "agent çevrimiçi" görünür)
 */

require('dotenv').config();
const { createClient } = require('@supabase/supabase-js');
const net = require('net');
const fs = require('fs');
const path = require('path');
const {
  buildKitchenTicket,
  buildCashierReceipt,
  buildTestReceipt,
} = require('./escpos');

// ============================================================
// CONFIG
// ============================================================

const SUPABASE_URL = process.env.SUPABASE_URL;
const SUPABASE_SERVICE_KEY = process.env.SUPABASE_SERVICE_KEY;
const BUSINESS_ID = process.env.BUSINESS_ID;
const AGENT_ID = process.env.AGENT_ID;
const AGENT_NAME = process.env.AGENT_NAME || 'Kafe PC';

if (!SUPABASE_URL || !SUPABASE_SERVICE_KEY || !BUSINESS_ID || !AGENT_ID) {
  console.error('⛔ EKSİK KONFIGÜRASYON');
  console.error('');
  console.error('.env dosyasında şunlar gerekli:');
  console.error('  SUPABASE_URL=https://xxx.supabase.co');
  console.error('  SUPABASE_SERVICE_KEY=...');
  console.error('  BUSINESS_ID=...');
  console.error('  AGENT_ID=...');
  console.error('  AGENT_NAME="Kasa Bilgisayarı"');
  console.error('');
  console.error('İlk kurulum için: npm run setup');
  process.exit(1);
}

const supabase = createClient(SUPABASE_URL, SUPABASE_SERVICE_KEY, {
  auth: { persistSession: false },
});

const VERSION = '1.0.0';

// ============================================================
// LOGGING
// ============================================================

function ts() {
  const d = new Date();
  return `[${d.toLocaleTimeString('tr-TR')}]`;
}
function log(msg) { console.log(`${ts()} ${msg}`); }
function logError(msg, err) {
  console.error(`${ts()} ❌ ${msg}`);
  if (err) console.error(err);
}
function logSuccess(msg) { console.log(`${ts()} ✅ ${msg}`); }

// ============================================================
// TCP YAZDIRMA
// ============================================================

function sendToNetworkPrinter(ipAddress, port, data) {
  return new Promise((resolve) => {
    const client = new net.Socket();
    let settled = false;

    const timeout = setTimeout(() => {
      if (settled) return;
      settled = true;
      client.destroy();
      resolve({ success: false, error: `Zaman aşımı (${ipAddress}:${port} yanıt vermedi)` });
    }, 10000);

    client.on('error', (err) => {
      if (settled) return;
      settled = true;
      clearTimeout(timeout);
      resolve({ success: false, error: err.message });
    });

    client.on('close', () => {
      if (settled) return;
      settled = true;
      clearTimeout(timeout);
      resolve({ success: true });
    });

    client.connect(port, ipAddress, () => {
      client.write(data, (err) => {
        if (err) {
          if (settled) return;
          settled = true;
          clearTimeout(timeout);
          client.destroy();
          resolve({ success: false, error: err.message });
          return;
        }
        // 500ms bekle, yazıcının veriyi işlemesi için
        setTimeout(() => {
          client.end();
        }, 500);
      });
    });
  });
}

// ============================================================
// JOB İŞLEME
// ============================================================

async function processJob(jobId) {
  log(`📄 Yeni iş: ${jobId.slice(0, 8)}...`);

  // 1. Job detaylarını çek (printer dahil)
  const { data: job, error: jobErr } = await supabase
    .from('print_jobs')
    .select('*, printer:printer_id(*)')
    .eq('id', jobId)
    .maybeSingle();

  if (jobErr || !job) {
    logError(`Job bulunamadı: ${jobId}`, jobErr);
    return;
  }

  if (job.status !== 'pending') {
    log(`↪ Atlandı (durum: ${job.status})`);
    return;
  }

  const printer = job.printer;
  if (!printer) {
    await markFailed(jobId, 'Yazıcı bulunamadı');
    return;
  }

  // Sadece network yazıcıları işle
  if (printer.connection_type !== 'network') {
    log(`↪ Atlandı (${printer.connection_type} - tarayıcı işleyecek)`);
    return;
  }

  if (!printer.ip_address) {
    await markFailed(jobId, 'IP adresi yok');
    return;
  }

  // 2. Job'u "printing" yap (diğer agent çekmesin)
  const { error: claimErr } = await supabase
    .from('print_jobs')
    .update({ status: 'printing', agent_id: AGENT_ID })
    .eq('id', jobId)
    .eq('status', 'pending');

  if (claimErr) {
    logError('Claim başarısız', claimErr);
    return;
  }

  // 3. İşletme + sipariş verilerini çek
  const { data: business } = await supabase
    .from('businesses')
    .select('name, tagline_tr, tagline_en, phone, address, logo_url, receipt_settings')
    .eq('id', BUSINESS_ID)
    .maybeSingle();

  if (!business) {
    await markFailed(jobId, 'İşletme bulunamadı');
    return;
  }

  const settings = business.receipt_settings || {};

  const baseOpts = {
    paperWidth: printer.paper_width || 48,
    businessName: business.name,
    businessTagline: business.tagline_tr || business.tagline_en || undefined,
    businessPhone: business.phone || undefined,
    businessAddress: business.address || undefined,
    customHeader: settings.header_text,
    customFooter: settings.footer_text,
    showLogo: settings.show_logo,
    logoUrl: business.logo_url,
    showTagline: settings.show_tagline,
    showPhone: settings.show_phone,
    showAddress: settings.show_address,
    kitchenBigFont: settings.kitchen_big_font,
    kitchenShowPrices: settings.kitchen_show_prices,
    kitchenShowNoteHighlight: settings.kitchen_show_note_highlight,
    reviewQrEnabled: settings.review_qr_enabled,
    reviewQrText: settings.review_qr_text,
  };

  let bytes;

  // Preview test (manuel tetikli, order_id yok) için mock order üret
  const isPreviewTest =
    !job.order_id &&
    (job.job_type === 'cashier' || job.job_type === 'kitchen') &&
    job.triggered_by === 'manual';

  if (job.job_type === 'test') {
    bytes = buildTestReceipt(printer.paper_width || 48);
  } else if (isPreviewTest || job.order_id) {
    let orderRow;
    let itemRows;
    let stationName;

    if (isPreviewTest) {
      log(`  🎬 Önizleme testi - mock sipariş kullanılıyor`);
      // Mock sipariş - önizlemeyle aynı örnek
      orderRow = {
        id: 'preview-test-' + Date.now().toString(36),
        created_at: new Date().toISOString(),
        order_type: 'dine_in',
        table: { name: '4' },
        customer_name: 'Ahmet Yılmaz',
        customer_phone: null,
        note: null,
        subtotal: 130.0,
        total: 130.0,
      };
      itemRows = [
        {
          id: 'mock-item-1',
          product_id: null,
          product_name: 'Latte',
          quantity: 2,
          unit_price: 50.0,
          note: null,
          station_id: job.station_id || null,
          options: [
            {
              preset_name: 'Süt',
              value_name: 'Yulaf',
              price_delta: 5,
            },
          ],
        },
        {
          id: 'mock-item-2',
          product_id: null,
          product_name: 'Kurabiye',
          quantity: 1,
          unit_price: 25.0,
          note: 'Fazla kavrulmasın',
          station_id: job.station_id || null,
          options: [],
        },
      ];

      if (job.station_id) {
        const { data: st } = await supabase
          .from('stations')
          .select('name')
          .eq('id', job.station_id)
          .maybeSingle();
        stationName = st?.name;
      }
    } else {
      // Gerçek sipariş
      const { data: orderData, error: orderErr } = await supabase
        .from('orders')
        .select('*, table:table_id(name)')
        .eq('id', job.order_id)
        .maybeSingle();

      if (orderErr) {
        logError('Sipariş çekme hatası', orderErr);
        await markFailed(jobId, `Sipariş sorgulanamadı: ${orderErr.message}`);
        return;
      }

      if (!orderData) {
        await markFailed(jobId, 'Sipariş bulunamadı');
        return;
      }

      orderRow = orderData;

      const { data: items } = await supabase
        .from('order_items')
        .select('*')
        .eq('order_id', job.order_id);
      itemRows = items;

      if (job.station_id) {
        const { data: st } = await supabase
          .from('stations')
          .select('name')
          .eq('id', job.station_id)
          .maybeSingle();
        stationName = st?.name;
      }
    }

    // Mutfak job'u ise sadece o istasyonun item'larını al
    // Eğer order_items'ta station_id NULL ise products'tan lookup yap
    let items = itemRows || [];

    // Eksik station_id'leri products'tan tamamla
    const missingStationIds = items.filter((it) => !it.station_id && it.product_id);
    if (missingStationIds.length > 0) {
      const productIds = [...new Set(missingStationIds.map((it) => it.product_id))];
      const { data: products } = await supabase
        .from('products')
        .select('id, station_id')
        .in('id', productIds);

      const productStationMap = new Map();
      (products || []).forEach((p) => {
        if (p.station_id) productStationMap.set(p.id, p.station_id);
      });

      items = items.map((it) => ({
        ...it,
        station_id: it.station_id || productStationMap.get(it.product_id) || null,
      }));
    }

    if ((job.job_type === 'kitchen' || job.job_type === 'reprint_kitchen') && job.station_id) {
      const beforeCount = items.length;
      items = items.filter((it) => it.station_id === job.station_id);
      log(`  📦 ${beforeCount} item'dan ${items.length} tanesi bu istasyona (${stationName || job.station_id.slice(0, 8)})`);
    }

    // Options JSONB olarak order_items.options kolonunda duruyor
    const itemsForPrint = items.map((it) => {
      // options JSONB array olabilir: [{preset_name, value_name, price_delta}, ...]
      const rawOpts = Array.isArray(it.options) ? it.options : [];
      return {
        product_name: it.product_name,
        quantity: it.quantity,
        unit_price: it.unit_price,
        note: it.note || null,
        options: rawOpts.map((o) => ({
          preset_name: o.preset_name || '',
          value_name: o.value_name || '',
          price_delta: o.price_delta || 0,
        })),
      };
    });

    const orderData = {
      order_no: orderRow.id.slice(0, 8).toUpperCase(),
      created_at: orderRow.created_at,
      order_type: orderRow.order_type,
      table_label: orderRow.table?.name || null,
      customer_name: orderRow.customer_name,
      customer_phone: orderRow.customer_phone,
      note: orderRow.note,
      subtotal: orderRow.subtotal,
      total: orderRow.total,
      items: itemsForPrint,
    };

    // Review QR URL
    if (baseOpts.reviewQrEnabled && (job.job_type === 'cashier' || job.job_type === 'reprint_cashier')) {
      const panelUrl = process.env.PANEL_URL || 'https://alegstudio.com';
      if (isPreviewTest) {
        // Preview için örnek demo URL (gerçek değerlendirme sayfası yok)
        baseOpts.reviewQrUrl = `${panelUrl}/deg/demo`;
      } else {
        baseOpts.reviewQrUrl = `${panelUrl}/deg/${orderRow.id}`;
      }
    }

    if (job.job_type === 'kitchen' || job.job_type === 'reprint_kitchen') {
      bytes = buildKitchenTicket(orderData, baseOpts, stationName);
    } else {
      // Cashier fişi - logo varsa önce raster logo bas, sonra fiş
      const cashierBytes = buildCashierReceipt(orderData, baseOpts);
      const isCashier = job.job_type === 'cashier' || job.job_type === 'reprint_cashier';

      if (isCashier && baseOpts.showLogo !== false && baseOpts.logoUrl) {
        try {
          log(`  🖼 Logo hazırlanıyor...`);
          const { buildLogoBytes } = require('./logo-raster');
          // Kağıt 80mm=384 pixel, 58mm=256 pixel genişlik
          const maxWidth = (printer.paper_width || 48) === 48 ? 200 : 160;
          const logoBytes = await buildLogoBytes(baseOpts.logoUrl, maxWidth);
          if (logoBytes) {
            // Init komutu + logo + cashier byte'ları
            // Cashier buffer başında zaten INIT + CP857 var, ona dokunma
            // Logo'yu başa ekle, sonra cashier byte'ları
            bytes = Buffer.concat([logoBytes, cashierBytes]);
            log(`  ✅ Logo eklendi (${logoBytes.length} byte)`);
          } else {
            bytes = cashierBytes;
            log(`  ⚠️ Logo yüklenemedi, logosuz basılıyor`);
          }
        } catch (err) {
          log(`  ⚠️ Logo hatası: ${err.message}`);
          bytes = cashierBytes;
        }
      } else {
        bytes = cashierBytes;
      }
    }
  } else {
    await markFailed(jobId, 'Geçersiz job tipi');
    return;
  }

  // 4. Yazıcıya gönder (kopya sayısı kadar)
  const copies = Math.max(1, Math.min(printer.copies || 1, 5));
  let result = { success: true };

  log(`🖨 Basılıyor → ${printer.name} (${printer.ip_address}:${printer.port}) x${copies}`);

  for (let i = 0; i < copies; i++) {
    result = await sendToNetworkPrinter(printer.ip_address, printer.port || 9100, bytes);
    if (!result.success) break;
    if (i < copies - 1) await new Promise((r) => setTimeout(r, 500));
  }

  if (result.success) {
    await supabase
      .from('print_jobs')
      .update({ status: 'success', completed_at: new Date().toISOString() })
      .eq('id', jobId);

    await supabase
      .from('printer_agents')
      .update({
        last_job_at: new Date().toISOString(),
        jobs_processed: (job.jobs_processed || 0) + 1,
      })
      .eq('id', AGENT_ID);

    logSuccess(`Basıldı → ${printer.name}`);
  } else {
    await markFailed(jobId, result.error);
    logError(`Basma başarısız: ${result.error}`);
  }
}

async function markFailed(jobId, errorMsg) {
  await supabase
    .from('print_jobs')
    .update({
      status: 'failed',
      error_message: errorMsg,
      completed_at: new Date().toISOString(),
    })
    .eq('id', jobId);
}

// ============================================================
// HEARTBEAT
// ============================================================

async function heartbeat() {
  try {
    await supabase
      .from('printer_agents')
      .update({
        last_seen_at: new Date().toISOString(),
        version: VERSION,
      })
      .eq('id', AGENT_ID);
  } catch (err) {
    logError('Heartbeat hatası', err);
  }
}

// ============================================================
// PENDING JOB TARAMA (başlangıçta)
// ============================================================

async function scanPendingJobs() {
  log('🔍 Bekleyen işler taranıyor...');
  const { data: jobs, error } = await supabase
    .from('print_jobs')
    .select('id, printer:printer_id(connection_type)')
    .eq('status', 'pending')
    .order('created_at', { ascending: true })
    .limit(20);

  if (error) {
    logError('Tarama hatası', error);
    return;
  }

  const networkJobs = (jobs || []).filter(
    (j) => j.printer?.connection_type === 'network'
  );

  if (networkJobs.length === 0) {
    log('  Bekleyen network işi yok');
    return;
  }

  log(`  ${networkJobs.length} iş bulundu, işleniyor...`);
  for (const job of networkJobs) {
    await processJob(job.id);
  }
}

// ============================================================
// MAIN
// ============================================================

async function main() {
  console.log('');
  console.log('╔════════════════════════════════════════╗');
  console.log('║   ALEG PRINTER AGENT                   ║');
  console.log(`║   Versiyon: ${VERSION.padEnd(27)}║`);
  console.log(`║   Agent: ${AGENT_NAME.padEnd(30)}║`);
  console.log('╚════════════════════════════════════════╝');
  console.log('');

  // İlk heartbeat
  await heartbeat();
  logSuccess('Supabase bağlantısı kuruldu');

  // Bekleyen işleri tara
  await scanPendingJobs();

  // Realtime dinle
  const channel = supabase
    .channel('print_jobs_agent')
    .on(
      'postgres_changes',
      {
        event: 'INSERT',
        schema: 'public',
        table: 'print_jobs',
        filter: `business_id=eq.${BUSINESS_ID}`,
      },
      async (payload) => {
        if (payload.new.status !== 'pending') return;
        await processJob(payload.new.id);
      }
    )
    .subscribe((status) => {
      if (status === 'SUBSCRIBED') {
        logSuccess('Yeni işler dinleniyor (realtime aktif)');
        log('💡 Çıkmak için Ctrl+C');
        console.log('');
      }
    });

  // Her 30sn heartbeat
  setInterval(heartbeat, 30000);

  // Graceful shutdown
  process.on('SIGINT', async () => {
    console.log('');
    log('👋 Kapatılıyor...');
    await supabase.removeChannel(channel);
    process.exit(0);
  });
}

main().catch((err) => {
  logError('Başlatma hatası', err);
  process.exit(1);
});
