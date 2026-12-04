# Login setup (Manpower Data Portal)

Website par login lagane ke liye Netlify me 3 secret settings chahiye.
Ye passwords GitHub par kabhi nahi jaate (repo public hai).

| Netlify setting   | Kya hai                                        |
|-------------------|------------------------------------------------|
| `PORTAL_USERS`    | Saare users aur unke encrypted passwords       |
| `SESSION_SECRET`  | Login cookie ki secret key                     |
| `GOOGLE_SHEET_ID` | `1cq5EsqGeAT_0gj1t3HiBLpeR4TONata9efGtcDSYfas` |

## 1. User banana

`manpower-portal` folder me PowerShell kholo aur chalao:

```powershell
python tools\manage_users.py add shivam
```

- Ye ek password dikhayega. **Use turant note kar lo**, dobara nahi dikhega.
- Apna password chahiye to: `python tools\manage_users.py add shivam MeraPassword123`
- Har naye user ke liye yahi command chalao.
- Aakhir me jo `{"shivam":"scrypt$..."}` wali lambi line aati hai, wahi `PORTAL_USERS` ki value hai.

Aur commands:

```powershell
python tools\manage_users.py list            # saare users
python tools\manage_users.py remove shivam   # user hatao
python tools\manage_users.py env             # PORTAL_USERS line dobara dikhao
python tools\manage_users.py secret          # naya SESSION_SECRET
```

## 2. Netlify me settings daalna

Netlify → **Project configuration → Environment variables → Add a variable**:

1. Key `PORTAL_USERS`, value = upar wali lambi line
2. Key `SESSION_SECRET`, value = `python tools\manage_users.py secret` ka output
3. Key `GOOGLE_SHEET_ID`, value = upar table wala ID

## 3. Naya user jodna / hatana (baad me)

1. `add` ya `remove` command chalao.
2. Nayi `PORTAL_USERS` line copy karo.
3. Netlify me `PORTAL_USERS` edit karke value badlo.
4. Netlify → **Deploys → Trigger deploy → Deploy project**.

Hataya gaya user turant logout ho jaata hai.
Sabko logout karna ho to `SESSION_SECRET` badal do.

## 4. "Send to Sheet" (website ke badlav Google Sheet me bhejna)

Iske liye Google ka ek "service account" chahiye (ek baar ka setup):

1. https://console.cloud.google.com par ek project banao.
2. **Google Sheets API** ko *Enable* karo.
3. **IAM & Admin → Service Accounts → Create service account** (koi role nahi chahiye).
4. Us account me **Keys → Add key → Create new key → JSON**. Ek `.json` file download hogi.
5. PowerShell me: `python tools\google_key.py "C:\path\to\key.json"`
6. Netlify me 2 settings banao: `GOOGLE_CLIENT_EMAIL` aur `GOOGLE_PRIVATE_KEY` (tool ka output).
7. Google Sheet ko `GOOGLE_CLIENT_EMAIL` wale e-mail ke saath **Editor** bana ke share karo.
8. Netlify → Deploys → Trigger deploy. Phir `.json` file delete kar do.

Button dabane par sirf woh records likhe jaate hain jo website par badle gaye.
Website ka "Pending" sheet me khali cell ke roop me likha jaata hai.

## 5. Users page aur roles (website ke andar)

Admin login karke menu me **👥 Users** kholo. Wahan:

- **Naya user**: username, password (kam se kam 8 akshar) aur role chuno, phir **Add user**.
- **Role badalna**: user ke saamne wala dropdown badlo. Turant lagu hota hai.
- **🔑 Reset password**: user password bhool jaaye to naya password set karo aur use khud bata do.
- **🗑 Remove**: user turant logout ho jaata hai.

| Role   | Kya kar sakta hai                                  |
|--------|----------------------------------------------------|
| Admin  | Sab kuch + Send to Sheet + users sambhalna          |
| Editor | Status aur Remark badalna                           |
| Viewer | Sirf dekhna                                         |

Har user menu me **🔑 Change password** se apna password khud badal sakta hai.
Password badalte hi doosre devices par woh user logout ho jaata hai.

**Main admin** wahi hain jo `PORTAL_USERS` (Netlify) me hain. Unhe website se hataya
ya badla nahi ja sakta. Agar main admin apna website wala password bhool jaaye, to
section 3 wala purana tareeka (naya `PORTAL_USERS` + Trigger deploy) hamesha kaam karta hai.
