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
