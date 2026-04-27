# AGENT FİX - "SİPARİŞ BULUNAMADI" HATASI

## SORUN
Agent "Yeni iş" gördükten sonra "Sipariş bulunamadı" hatası
veriyordu çünkü "tables" tablosundan "label" kolonu çekmeye
çalışıyordu. Gerçek kolon adı "name".

## ÇÖZÜM
agent.js güncellendi:
- .select('*, table:table_id(label)') → table:table_id(name)
- orderRow.table?.label → orderRow.table?.name
- Hata durumunda daha iyi log

## UYGULAMA

1. Agent penceresinde Ctrl+C ile durdur
2. Bu klasördeki yeni agent.js'i
   C:\Users\aliik\OneDrive\Desktop\aleg-printer-agent\agent.js
   dosyasının üstüne kopyala
3. Tekrar başlat:
   node agent.js
4. Yeni sipariş ver, log'larda şunu görmelisin:
   [HH:MM] 📄 Yeni iş: xxx...
   [HH:MM] 🖨 Basılıyor → bar deneme (192.168.1.87:9100) x1
   [HH:MM] ✅ Basıldı → bar deneme
5. YAZICIDAN GERÇEK MUTFAK FİŞİ ÇIKAR!
