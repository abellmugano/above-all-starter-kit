# Canonicalização Unicode e `uia_pass_token`

O MDS-Core e os plugins UIA partilham a mesma forma canónica **RFC 8785 (JCS)**
para evitar divergências entre Python e JavaScript, incluindo em chinês,
árabe, hindi, emoji e caracteres não-BMP.

## Implementações

- **Python / MDS-Core:** `rfc8785.dumps(payload).decode("utf-8")` na
  implementação de referência do MDS-Core (repositório privado); o hash é
  SHA-256 sobre os bytes UTF-8 canónicos.
- **JavaScript / UIA:** `jcsSerialize` no módulo partilhado
  `plugins/lib/jcs.js` da implementação de referência (repositório privado),
  reutilizado pelo `uia-core` e pelo `legacy-modernization-advisor`.
- As chaves de objetos são ordenadas por unidades UTF-16, como exige o JCS.
  Strings são preservadas sem normalização NFC/NFD; emojis e scripts não-BMP
  mantêm os mesmos code points/bytes nas duas linguagens.
- O `uia-core` calcula o `content_hash` do draft com JCS + SHA-256; o
  `uia-gatekeeper` e o `mds-authority-bridge` aplicam o mesmo `compactDraft`
  (remoção de `null`/`undefined`) antes de auditar, assinar e enviar ao MDS.

## `uia_pass_token` v2

O token continua a ser:

```text
v2.<timestamp>.<audit_id>.<hmac_sha256(MDS_UIA_PASS_SECRET, "<draft_hash>:<timestamp>:<audit_id>")>
```

O MDS valida o token contra o `content_hash` calculado a partir do draft
canónico recebido. Como a interface e os locales só alteram apresentação,
nunca o payload, o hash e o token permanecem estáveis entre idiomas e direções
(LTR/RTL). Campos de schema/auditoria do MDS continuam em inglês canónico.

## Testes de paridade

Os testes de paridade vivem no repositório privado de referência (o Starter Kit
não inclui o MDS-Core nem o plugin UIA). As fixtures cobrem chinês, árabe,
hindi, emoji, família emoji, matemática não-BMP, desert alphabet, caracteres
combinantes, controlos e um caso de compactação de `null`.

No repositório privado, executar com o ambiente Python do MDS (tem `rfc8785`) e
Node.js no PATH:

```powershell
mds-core\api\.venv\Scripts\python.exe -m unittest tests.test_jcs_unicode_parity -v
```

O teste compara: forma canónica Python↔JS, SHA-256 do draft, `compactDraft`
equivalente e o `uia_pass_token` v2 produzido por ambos os lados. Cobre ainda
a ausência de normalização Unicode implícita.
