# Instalar no Oracle Cloud (Always Free)

**1. Conta** (só você pode fazer: exige documento, telefone e cartão para verificação; não é cobrado no plano Always Free)
cloud.oracle.com → *Sign up* → escolha a região **São Paulo (Vinhedo)** → confirme o e-mail e o cartão.

**2. Criar a VM** — Compute → Instances → *Create instance*
- Imagem: **Ubuntu 22.04** · Shape: **VM.Standard.A1.Flex** (ARM, 1–2 OCPU, 6–12 GB; é Always Free). Se faltar capacidade ARM, use *VM.Standard.E2.1.Micro*.
- Baixe a chave SSH quando pedir e guarde.
- Em *Networking → Subnet → Security List*, adicione regras de entrada TCP **80** e **443** (origem 0.0.0.0/0).

**3. DNS** — crie um registro **A** do seu domínio (ex.: acampa.seudominio.com.br) apontando para o IP público da VM.
(Sem domínio: dá para usar um gratuito do DuckDNS.)

**4. Instalar** — do seu computador:
```bash
scp -i chave.key -r acampa ubuntu@IP_DA_VM:~/acampa
ssh -i chave.key ubuntu@IP_DA_VM "bash ~/acampa/deploy/oracle-setup.sh acampa.seudominio.com.br"
```
No fim aparece o endereço. A senha do painel fica em `/opt/acampa/.env`.

**5. Depois**: preencha `ANTHROPIC_API_KEY` e as credenciais do WhatsApp no `.env` e rode `sudo systemctl restart acampa`.
Backups diários ficam em `/var/backups/acampa` (14 dias); baixe cópias de vez em quando.
