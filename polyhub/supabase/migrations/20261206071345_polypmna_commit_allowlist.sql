-- Allow the exact GitHub Commits API query used to resolve the immutable
-- poly-pmna-pdf-files commit that published manifests/notes-2021.json.
-- (`manifest.sourceCommit` is the website repo's commit, not the PDF repo's.)
create or replace function public.ingestion_url_allowed(p_url text)
returns boolean
language plpgsql immutable set search_path = ''
as $$
declare
  v_host text;
  v_path text;
  v_query text;
begin
  if p_url is null or char_length(p_url) > 1000 then
    return false;
  end if;
  if p_url !~ '^https://[A-Za-z0-9.-]+(?::443)?/[A-Za-z0-9/._~%()+-]*(?:\?[A-Za-z0-9=&%._+:-]*)?$' then
    return false;
  end if;
  v_host := lower(substring(p_url from '^https://([^/:?#]+)'));
  v_path := substring(p_url from '^https://[^/]+(/[^?#]*)');
  v_query := coalesce(substring(p_url from '(\?[^#]*)$'), '');
  if v_path is null
     or position('..' in v_path) > 0
     or position('%2e' in lower(v_path)) > 0
     or position('%2f' in lower(v_path)) > 0
     or position('%5c' in lower(v_path)) > 0
     or position('\' in v_path) > 0 then
    return false;
  end if;
  if v_host in ('nsspolytechnic.ac.in', 'www.nsspolytechnic.ac.in') then
    return v_path = '/questions.php' or v_path like '/pdf/questions/%';
  elsif v_host in ('wptckylm.org', 'www.wptckylm.org') then
    return v_path in ('/prevQuestions.php', '/PrintQues.php', '/frmprevQuestions.php') or v_path like '/QP/%';
  elsif v_host = 'raw.githubusercontent.com' then
    return v_path ~ '^/nandurpm/poly-pmna-pdf-files/[a-f0-9]{40}/notes/2021/[A-Za-z0-9._-]+/v[0-9]+/[A-Za-z0-9._-]+\.pdf$';
  elsif v_host = 'api.github.com' then
    if v_path like '/repos/nandurpm/poly-pmna-pdf-files/contents/%' then
      return true;
    end if;
    return v_path = '/repos/nandurpm/poly-pmna-pdf-files/commits'
      and v_query = '?path=manifests/notes-2021.json&sha=main&per_page=1';
  end if;
  return false;
end;
$$;

revoke all on function public.ingestion_url_allowed(text) from public, anon, authenticated;
