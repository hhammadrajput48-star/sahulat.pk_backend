# API testing by hand (curl)

Full list of endpoints: `docs/API.md` and `docs/openapi.json` (import into Postman/Insomnia).
Login uses cookies, so keep a cookie jar (`-c`/`-b`). Browsers send `Origin`; add it for state-changing calls.

```
BASE=http://localhost:5000/api/v1
O="Origin: http://localhost:3000"

# 1) health
curl $BASE/health

# 2) register (dev: the OTP/verification email is printed in the server console)
curl -X POST $BASE/auth/register -H "$O" -H "Content-Type: application/json" \
  -d '{"fullName":"Ali Khan","email":"ali@example.com","password":"Str0ng!Passw0rd","role":"customer"}'

# 3) login (saves cookies)
curl -c jar.txt -X POST $BASE/auth/login -H "$O" -H "Content-Type: application/json" \
  -d '{"identifier":"ali@example.com","password":"Str0ng!Passw0rd"}'

# 4) who am I
curl -b jar.txt $BASE/auth/me

# 5) add an address
curl -b jar.txt -X POST $BASE/addresses -H "$O" -H "Content-Type: application/json" \
  -d '{"line1":"House 12, Street 4","area":"Gulshan-e-Iqbal","location":{"longitude":67.09,"latitude":24.92}}'

# 6) browse public catalog
curl "$BASE/categories"
curl "$BASE/services?page=1&limit=10"
```

Expected errors: no cookie → 401; foreign Origin → 403; bad body → 422; someone else's id → 404.

Automatic tests: `npm test` runs everything (needs Redis; MongoDB is started in memory; ~13+ minutes). Unit tests only: `npx vitest run tests/unit` (needs Redis).
