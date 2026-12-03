APNA BAZAAR - Multi-vendor Marketplace
======================================

CHALANE KA TAREEQA
  1. "Start Marketplace.bat" par double-click karein. Kaali window khuli rehne dein.
  2. Browser mein ye pages khulte hain:
       Storefront (customers)   http://localhost:3000/
       Seller Centre            http://localhost:3000/seller
       Admin Panel (aap)        http://localhost:3000/admin
  3. Band karne ke liye kaali window band kar dein.

DEMO LOGINS (har login page par "Fill in" ka link bhi hai)
  Admin      admin@demo.pk      password: admin123
  Seller     seller@demo.pk     password: seller123   (doosra: seller2@demo.pk)
  Customer   customer@demo.pk   password: customer123
  Asli istemal se pehle ye demo accounts hata dein ya passwords badal dein.

ORDER KA SAFAR
  Customer order karta hai (COD)        -> Pending
  Seller "Pack & ready to ship" karta   -> Ready to ship (courier + tracking no, label print)
  Seller "Handed to courier"            -> Shipped
  Admin "Mark delivered"                -> Delivered: seller ke balance mein paisa aata hai
                                           (item price - commission - payment fee)
  Admin > Finance > "Create payouts now" -> payout banta hai; bank transfer ke baad "Mark as paid"
  Return: customer request -> Admin approve -> refund, seller se katoti, stock wapas

COURIER KE PAISAY, PAYOUTS, CHARGES AUR TAX (Admin > Courier payments)
  COD ka paisa courier collect karta hai aur baad mein aap ko deta hai, apne charges kaat kar. Is ka hisaab:
    - Parcel delivered hone par har order ke liye "courier due" banta hai: COD - courier ke charges (delivery, fuel,
      COD fee, tax). Charges Courier payments > Rates mein diye hue rates se andaza hote hain.
    - Courier payment bheje to Courier payments > "Record payment": courier chunein, orders chunein (ya courier ke
      statement ke tracking numbers paste karein), asli charges likhein, jo raqam mili wo likhein. Farq (kam/zyada)
      khud nikal kar P&L mein jata hai.
    - Vendor ka payout tab tak ROKA rehta hai jab tak courier ne us order ka paisa nahi diya (Settings mein badal sakte hain).
    - Failed delivery par courier ka return charge banta hai.
    - Settings > "Money, courier costs and tax": delivery/return charges marketplace bear kare ya vendor (vendor ke payout se katay),
      aur aap ki fees (commission + payment fee) par tax % jo vendor se liya jata hai.
    - Payout statement aur commission invoice mein ab tax aur delivery/return charges ke columns bhi hain (dono portals mein).
    - Apni delivery team (Self Delivery) ko Rates mein "own delivery team" mark karein: us par courier ka paisa nahi banta.

EXPENSES, ACCOUNTS, REPORTS AUR PROFIT & LOSS (Admin)
  Expenses: rent, salaries, bills, marketing, courier/office kharchay. Paid ya unpaid bill, tax, monthly repeat, categories.
  Accounts & cash: bank/cash accounts, har payout / courier payment / expense / transfer ka cash book, aur poori tasveer:
    kitna paisa hai, couriers/vendors se kitna lena hai, vendors/bills ko kitna dena hai, net position.
  Profit & loss: income (commission, fees, shipping fees, vendors ko billed charges) - courier costs - expenses = net profit,
    mahine ba mahine columns, print aur CSV.
  Reports (Admin > All reports): sales (daily/vendor/category/product), orders, returns, cancellations, customers,
    vendor earnings, payouts, vendor balances, courier performance/ageing/charges/payments, stock value, tax summary,
    expenses, cash book. Har report date range se, print aur Excel (CSV) download ke saath.
  Vendors ke liye Seller Centre > Reports: unka apna sales, earnings, products, returns, stock, payouts.

STOREFRONT CMS (Admin > Storefront: Banners, Pages, Homepage & site)
  Banners (headline, button, rang, picture, dates, tarteeb), pages (About, Privacy, Terms, FAQ ... apna likhein),
  announcement bar, homepage sections on/off, contact details, social links, footer, SEO text.
  Products: Vendor Seller Centre se apne products dalte hain. Admin bhi Products > "+ Add product" / "Edit" se
  kisi bhi vendor ke liye product add ya edit kar sakta hai (photos, price, stock).

CLAUDE / DEVELOPER HANDOVER
  CLAUDE.md is folder mein hai: architecture, rules, kaise chalayein, tests (node tests/run-all.js). Naya developer ya
  naya Claude (kisi bhi account se) folder khol kar usay parh kar kaam sambhal sakta hai.

COURIER INTEGRATION (sirf Admin ke paas)
  Admin > Couriers > jis courier ko jorna ho us ke samne "Connect" dabayein. 3 aasan option aate hain:
    1. Sellers type the tracking number   (Manual) pehle jaisa. Kuch connect nahi hota.
    2. Connect <courier> automatically    courier chunein aur SIRF us ke account ki details bharein:
         Leopards Courier : API key + API password
         PostEx           : API token + Pickup address code
       Har field ke neeche likha hota hai ke wo courier ke portal mein kahan milti hai. Save dabane par details
       courier se check hoti hain; galat hon to kuch save nahi hota aur saaf lafzon mein wajah batayi jati hai.
       Details encrypt ho kar rakhi jati hain.
    3. Practice mode                      pretend courier: bina asli account ke sab kuch try karne ke liye
                                          (booking khud, tracking khud badalti hai). Abhi TCS isi par hai.
  Baqi couriers (TCS, M&P, BlueEX, Trax waghera): in ka ready-made connector abhi nahi hai, kyunke in ki API guide
  sirf business customers ko milti hai aur mere paas verified nahi thi (andaze se likhna galat hota). "Another courier"
  chunne par courier se maangi hui API guide + credentials developer ko dein (ya "Developer setup" mein bharein).
  Tab tak Manual rakhein: baqi sab kuch usi tarah chalta hai.
  KHABARDAR: Leopards aur PostEx ke connectors open-source integration code se bane hain (courier ki official guide se
  nahi) aur asli account par abhi test nahi hue; mock servers par 37 checks pass hue. Pehli dafa Connect ke baad
  "Preview booking request" se dekhein ke courier ko kya jayega, phir ek asli order se test karein.
  Leopards: vazan grams mein jata hai (unverified), customer ka sheher Leopards ki city list se match hota hai.
  Leopards/PostEx ki booking cancel karna un ke portal se hota hai (API se nahi); system yaad dilata hai.
  Jab courier jura ho:
    - seller "Pack & ready to ship" mein courier chunta hai -> parcel khud book, tracking no courier se aata hai
    - tracking har 5 minute mein check hoti hai
    - courier "delivered" kahe to order khud delivered ho jata hai: seller ko paisa / commission invoice,
      bilkul haath se delivered karne ki tarah. Order cancel karne par courier booking bhi cancel hoti hai (jahan API allow kare).
  Vendor courier accounts: jo seller apni logistics se deliver karta hai (Sellers > Terms > "Seller's own
  logistics") agar uska apna courier account (uski apni Leopards/PostEx ki details) hai to Admin > Couriers >
  "Vendor courier accounts" mein jorein. Phir us ki parcels us ke apne account se book hongi.
  Sirf Admin jor ya badal sakta hai; seller details kabhi nahi dekh sakta. Jis vendor ka account nahi jora
  wo us courier ke liye tracking number khud likhta hai.
  Details encrypt ho kar database mein rehti hain. Chabi data\secret.key hai (ya MP_SECRET_KEY).
  Backup mein secret.key saath rakhein (backup.js khud rakhta hai), warna details dobara daalni parengi.

TEST PRODUCTS AUR UN KI PHOTOS
  Marketplace mein 144 products, 6 dukaanein, 225 asli product photos, 9 customers aur
  ek mahine ki order history maujood hai (storefront, Admin aur Seller Centre mein nazar aati hai).
  Naye demo seller logins (password seller123): seller4@demo.pk Gadget Galaxy, seller5@demo.pk Urban Wear,
  seller6@demo.pk Home Nest (apni logistics, commission invoice), seller7@demo.pk Fresh Basket.
  Naye demo customers ka password customer123 (jaise usman.ali@demo.pk).
  Photos aur product data DummyJSON (dummyjson.com) ka free TEST data hai, ye sirf demo ke liye placeholder hain.
  Asli launch se pehle sellers apni asli photos lagayein (Seller Centre > Products > Edit).
  Dobara load karna ho: server band kar ke  node server\samples.js  (duplicate nahi banata).
  Dobara download karna ho: node tools\fetch-samples.js (internet chahiye).
  Bina demo ke clean marketplace chahiye to MP_DEMO=0 (DEPLOY.md dekhein).

DEPLOY / KISI AUR JAGAH LAGANA
  Poori tafseel DEPLOY.md mein hai (VPS, Docker, managed host, Windows).
  Ye poora folder hi product hai. "data" folder aap ka database + photos + documents hai.
  Backup:  node server\backup.js   (server chalte hue bhi safe copy banata hai)
  Clean install (demo ke baghair): data folder hata kar MP_DEMO=0, ADMIN_EMAIL, ADMIN_PASSWORD set karein.
  Password badalna: Admin > Settings aur Seller > Store Settings mein "Change password".

STOREFRONT RANKING (server\ranking.js)
  Har product ka score banta hai: haal ki sales (7 aur 30 din), lifetime sales, page views se
  orders ka ratio, rating (Bayesian), seller ki performance (on-time, cancel, return),
  listing ki quality (photos, highlights), nayi listing ka boost, discount, aur stock.
  Yehi score search, categories, Trending, Best sellers, Top rated, "Picked for you",
  "Customers also bought" aur "Similar products" mein order tay karta hai.
  Admin > Product approval > kisi product par click: uska rank aur score ka breakdown dikhta hai.
  Weights badalne hon to ranking.js ke shuru mein WEIGHTS hain.

SELLER REGISTRATION AUR APPROVAL
  Seller Centre login page > "Open a shop": 4 steps
    1. Account (naam, email, password)
    2. Business (seller type, shop name, CNIC/NTN, main category, CNIC front + back photo)
    3. Pickup aur return address
    4. Bank account (bank, title, IBAN, branch, cheque leaf photo)
  Admin > Sellers > "Review application": saari details, CNIC aur cheque ki photos,
  aur CNIC naam vs account title ka match dikhta hai. Approve ya Reject (wajah ke saath).
  Reject hone par seller Store Settings mein theek kar ke dobara bhej sakta hai.
  CNIC / cheque photos data\private mein hain; sirf admin aur wohi seller dekh sakta hai.

PRODUCT LISTING
  Har product mein 8 tak photos (pehli cover), highlights, description, warranty,
  dabbe mein kya hai, wazan aur size. Naye product ke liye kam az kam 1 photo zaroori hai.
  Admin > Product approval > "Review": saari photos aur details dekh kar approve / reject.

DO SETTLEMENT MODELS (Admin > Sellers > "Terms" se har seller ke liye set karein)
  1. Our logistics -> PAYOUT
     Hum deliver karte hain aur cash hum collect karte hain. Admin order ko delivered mark karta hai.
     Admin > Finance > "Create all payouts": har seller ka payout banta hai
     (item value - commission - payment fee). Bank transfer ke baad "Mark as paid".
  2. Seller's own logistics -> COMMISSION INVOICE
     Seller khud deliver karta hai, cash khud collect karta hai aur khud "Mark delivered" karta hai.
     Admin > Finance > "Create all invoices": order-wise commission invoice banta hai jo
     seller ke portal (Finance > Commission invoices) mein nazar aata hai.
     Seller pay kar ke "I have paid" + reference deta hai; admin "Payment received" se confirm karta hai.
  Dono documents (statement / invoice) dono portals mein same dikhte hain aur print ho sakte hain.

COMMISSION
  Category-wise: Admin > Categories & commission.
  Vendor-wise:   Admin > Sellers > "Terms" mein % likh dein; ye us seller ke sab products par
                 category rate ki jagah lagta hai. Khali chhor dein to category rate chalta hai.
  Terms sirf naye orders par lagti hain; purane orders apni purani terms par rehte hain.

DATA
  Sab kuch data\marketplace.db mein save hota hai (product photos data\uploads mein).
  Backup ke liye "data" folder copy kar lein.
  Bilkul naya shuru karne ke liye server band kar ke data\marketplace.db* delete kar dein;
  agli dafa demo data dobara ban jata hai.

ABHI KYA MANUAL HAI
  Payment sirf Cash on Delivery hai. Courier status aur seller payout admin haath se
  update karta hai. Asli payment gateway / courier API baad mein jor sakte hain.
  Ye system abhi sirf isi computer par chalta hai (localhost); internet par lagane ke
  liye hosting aur HTTPS chahiye hoga.

ZAROORAT
  Node.js 22.5 ya naya (is PC par %LOCALAPPDATA%\Programs\nodejs mein laga hua hai).
  Koi aur package install nahi karna.


==============================================================
BULK UPLOAD, EXPORT AUR BACKUP
==============================================================
Seller Centre: "Import, export & backup". Admin: "Import & export".

1) Bulk product upload (CSV file)
   - "Download sample file" se sample lein, usme apne products bharein, Excel mein "Save as CSV UTF-8" karein.
   - Pehle "Check file" dabayein: har row ka masla saaf zabaan mein dikhega, kuch save nahi hota.
   - Phir "Import" dabayein. SKU naya ho to product ban jata hai, SKU pehle se ho to update hota hai.
   - Khali cell = purani value waisi hi rehti hai. sale_price 0 likhein to sale khatam.
   - Photos: image_urls mein https links likhein (alag karne ke liye |). Photo na ho to product "inactive" draft ban jata hai.
   - Ek file mein ziyada se ziyada 3000 rows. Admin ki file mein pehla column "vendor" (shop ka naam) hota hai.
2) Bulk editing: "Export products" se products ki CSV lein, badlein, wapis import karein.
3) Orders export: date, status, layout (order ya item wise) ke sath. Seller ko sirf apne orders milte hain.
4) Sellers aur customers export (sirf admin). CNIC/bank wale columns sirf tab jab tick karein.
5) Seller backup: "Download my backup" ek ZIP deta hai (products, orders, earnings, payouts, returns, reviews, stock history, shop profile, aur photos). ZIP mein customers ka data aur bank details hote hain, isse mehfooz rakhein.
Note: file CSV hoti hai (.xlsx nahi). Sample file ke photo links example.com ke hain, unhein apne links se badlein.