# Lyra - Bíblia em áudio (áudios)

Repositório público dos áudios do app **Lyra - Bíblia em áudio**.

- `fontes.json` — configuração de fontes que o app lê remotamente:
  Cloudflare R2 é a fonte principal online; os pacotes por livro nos
  Releases deste repositório são o fallback (fonte reserva sinalizada
  no app). Ligar o R2 e liberar novas vozes é só atualizar este arquivo,
  sem nova versão do app.
- Releases `audio-{voz}-v1` — pacotes por livro
  (`{voz}-{ordem}-{LIVRO}.zip`, áudio + tempos de karaokê), para
  download offline e fallback.

Texto bíblico: Bíblia Livre (BLIVRE), licença CC BY. Narração gerada
na produção: Faber (masculina, completa) e Beatriz (feminina, em
geração).
