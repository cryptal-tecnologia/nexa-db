$ErrorActionPreference = 'Stop'
$repo = 'C:\Users\Lucas\Documents\Codex\2026-11-28\o-codex-materializa-quem-decide-n\outputs\nexa-db'
Set-Location $repo
$nl = "`n"
$src = (Resolve-Path '.\migrations\011_deposito_abate_divida.sql').Path
$dst = Join-Path (Resolve-Path '.\migrations').Path '037_operar_confirmacao.sql'
if (-not (Test-Path $dst)) { throw '037 nao existe' }
if ((Get-Item $dst).Length -ne 0) { throw '037 nao esta vazio' }
$lf = ([IO.File]::ReadAllText($src)) -replace "`r`n", $nl
$pat = "(?m)^  if auth\.uid\(\) is not null then\n    raise exception 'status do deposito so muda pelo backend'\n      using errcode = 'check_violation';\n  end if;$"
$rep = @(
  "  if auth.uid() is not null",
  "     and coalesce(pg_catalog.current_setting('cryptal.operando', true), '') <> 'on' then",
  "    raise exception 'status do deposito so muda pelo backend'",
  "      using errcode = 'check_violation';",
  "  end if;"
) -join $nl
$cnt = ([regex]::Matches($lf, $pat)).Count
if ($cnt -ne 1) { throw "patch: esperava 1 ocorrencia, achou $cnt" }
$patched = [regex]::Replace($lf, $pat, $rep)
if ($patched -notmatch 'cryptal\.operando') { throw 'marca nao entrou no patch' }
$hdr = @(
 '-- F-03: o trigger deposits_transicao barrava a troca de status em sessao autenticada',
 '-- patch: a marca de sessao cryptal.operando libera a transicao pelo backend/RPC',
 '-- base: definicao vigente em 011_deposito_abate_divida.sql',
 ''
) -join $nl
$rpc = @(
 '',
 '-- operar_disponivel: liga a marca de sessao antes de mudar o status',
 'drop function if exists public.operar_disponivel(bigint);',
 'create or replace function public.operar_disponivel(p_valor bigint default null)',
 'returns bigint',
 'language plpgsql',
 'security definer',
 "set search_path = ''",
 'as $$',
 'declare v_uid uuid; v_disp bigint; v_hold bigint; v_livre bigint; v_min bigint; v_valor bigint; v_d uuid;',
 'begin',
 '  v_uid := auth.uid();',
 '  if v_uid is null then raise exception ''sem sessao'' using errcode = ''not_null_violation''; end if;',
 '  select coalesce(sum(h.amount),0) into v_hold from public.deposit_holds as h where h.user_id = v_uid and not h.released;',
 '  select w.saldo_disponivel into v_disp from public.wallets as w where w.user_id = v_uid;',
 '  if v_disp is null then raise exception ''carteira ausente''; end if;',
 '  v_livre := v_disp - v_hold;',
 '  select s.value into v_min from public.settings as s where s.key = ''min_deposit'';',
 '  v_valor := coalesce(p_valor, v_livre);',
 '  if v_valor < coalesce(v_min, 20000) then raise exception ''minimo para operar: % centavos'', coalesce(v_min,20000) using errcode = ''check_violation''; end if;',
 '  if v_valor > v_livre then raise exception ''acima do disponivel: % centavos'', v_livre using errcode = ''check_violation''; end if;',
 '  perform pg_catalog.set_config(''cryptal.operando'', ''on'', true);',
 '  insert into public.deposits (user_id, amount, method) values (v_uid, v_valor, ''pix'') returning id into v_d;',
 '  update public.deposits set status = ''confirmed'' where id = v_d;',
 '  perform pg_catalog.set_config(''cryptal.operando'', '''', true);',
 '  return v_valor;',
 'end $$;',
 '',
 'revoke all on function public.operar_disponivel(bigint) from public, anon;',
 'grant execute on function public.operar_disponivel(bigint) to authenticated, service_role;',
 ''
) -join $nl
$out = $hdr + $patched + $rpc
[IO.File]::WriteAllText($dst, $out, (New-Object System.Text.UTF8Encoding($false)))
'OK escrito: ' + $dst
'linhas: ' + (($out -split $nl).Count)
Select-String -Path $dst -Pattern 'cryptal\.operando' | ForEach-Object { 'L' + $_.LineNumber + ': ' + $_.Line.Trim() }
'---'
git status --short -- migrations
