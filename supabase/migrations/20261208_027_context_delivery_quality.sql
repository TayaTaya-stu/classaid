-- 027: capture time != recognition save time. Private, bounded context retrieval and route counts.
BEGIN;
ALTER TABLE public.lecture_transcript_segments ADD COLUMN IF NOT EXISTS captured_from timestamptz;
ALTER TABLE public.lecture_transcript_segments ADD COLUMN IF NOT EXISTS captured_at timestamptz;
CREATE INDEX IF NOT EXISTS lecture_transcript_capture_idx
ON public.lecture_transcript_segments(session_id,(coalesce(captured_at,saved_at)),saved_at);

CREATE OR REPLACE FUNCTION public.append_lecture_context_v3(
 p_session_id uuid,p_text text,p_keywords text[],p_hashes text[],p_model text,p_received_at timestamptz,
 p_captured_from timestamptz,p_captured_at timestamptz
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE result jsonb;
BEGIN
 IF (p_captured_from IS NULL) <> (p_captured_at IS NULL) THEN RAISE EXCEPTION 'invalid_capture_time'; END IF;
 IF p_captured_at IS NOT NULL AND (p_captured_from>=p_captured_at
 OR p_captured_at>p_received_at OR p_captured_from<p_received_at-interval '95 seconds') THEN
  RAISE EXCEPTION 'invalid_capture_time';
 END IF;
 result:=public.append_lecture_context_v2(p_session_id,p_text,p_keywords,p_hashes,p_model,p_received_at);
 IF coalesce((result->>'inserted')::boolean,false) THEN
  UPDATE public.lecture_transcript_segments SET captured_from=p_captured_from,captured_at=p_captured_at
  WHERE session_id=p_session_id AND id=(result->>'recordId')::bigint;
 END IF;
 RETURN result;
END; $$;
REVOKE ALL ON FUNCTION public.append_lecture_context_v3(uuid,text,text[],text[],text,timestamptz,timestamptz,timestamptz) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.append_lecture_context_v3(uuid,text,text[],text[],text,timestamptz,timestamptz,timestamptz) TO service_role;

CREATE OR REPLACE FUNCTION public.find_lecture_evidence_v2(
 p_session_id uuid,p_before timestamptz,p_available_before timestamptz,p_query_terms text[],p_pdf_terms text[]
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE result jsonb;
BEGIN
 IF p_before IS NULL OR p_available_before IS NULL OR p_before>clock_timestamp()+interval '5 seconds'
 OR p_available_before>clock_timestamp()+interval '5 seconds' OR p_available_before<p_before
 OR coalesce(cardinality(p_query_terms),0)>100 OR coalesce(cardinality(p_pdf_terms),0)>3000 THEN
  RAISE EXCEPTION 'invalid_lookup';
 END IF;
 WITH eligible AS MATERIALIZED (
  SELECT *,coalesce(captured_at,saved_at) AS context_at FROM public.lecture_transcript_segments
  WHERE session_id=p_session_id AND coalesce(captured_at,saved_at)<=p_before AND saved_at<=p_available_before
 ), seeds AS (
  SELECT id,context_at FROM eligible
  WHERE keywords && p_query_terms
   OR EXISTS(SELECT 1 FROM unnest(p_query_terms) word WHERE length(word)>=2 AND strpos(transcript_search,lower(regexp_replace(word,'[[:space:]　]+','','g')))>0)
  ORDER BY (SELECT count(*) FROM unnest(keywords) word WHERE word=ANY(p_query_terms)) DESC,context_at DESC,id DESC LIMIT 4
 ), chosen AS (
  SELECT id FROM (SELECT id FROM eligible ORDER BY context_at DESC,id DESC LIMIT 6) recent
  UNION SELECT id FROM seeds
  UNION SELECT n.id FROM seeds seed CROSS JOIN LATERAL
   (SELECT e.id FROM eligible e WHERE (e.context_at,e.id)<(seed.context_at,seed.id) ORDER BY e.context_at DESC,e.id DESC LIMIT 1) n
  UNION SELECT n.id FROM seeds seed CROSS JOIN LATERAL
   (SELECT e.id FROM eligible e WHERE (e.context_at,e.id)>(seed.context_at,seed.id) ORDER BY e.context_at,e.id LIMIT 1) n
 ), terms AS (
  SELECT word,min(context_at) first_seen FROM eligible CROSS JOIN LATERAL unnest(keywords) word
  JOIN (SELECT DISTINCT unnest(coalesce(p_pdf_terms,'{}')) term) wanted ON word=wanted.term GROUP BY word
 )
 SELECT jsonb_build_object(
 'archiveStartedAt',(SELECT min(coalesce(captured_at,saved_at)) FROM public.lecture_transcript_segments WHERE session_id=p_session_id),
 'records',(SELECT coalesce(jsonb_agg(to_jsonb(e) ORDER BY e.context_at,e.id),'[]') FROM eligible e JOIN chosen c ON c.id=e.id),
 'spokenTerms',(SELECT coalesce(jsonb_agg(jsonb_build_object('term',word,'firstSeenAt',first_seen)),'[]') FROM terms)
 ) INTO result;
 RETURN result;
END; $$;
REVOKE ALL ON FUNCTION public.find_lecture_evidence_v2(uuid,timestamptz,timestamptz,text[],text[]) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.find_lecture_evidence_v2(uuid,timestamptz,timestamptz,text[],text[]) TO service_role;

-- Provenance/self-report, NOT an automatic measure of correctness or comprehension.
CREATE OR REPLACE VIEW public.v_analysis_reply_routes AS
SELECT s.session_number,l.session_id,l.human_post_id,hp.message AS student_message,ap.message AS ai_reply,
 l.mode,l.source_type,l.model_name,l.prompt_version,l.created_at,
 CASE WHEN l.source_type='fallback' THEN 'fixed_fallback'
 WHEN l.source_type='mock' THEN 'mock'
 WHEN l.source_type='none' THEN 'no_ai_reply'
 WHEN l.context_reference->>'responseRoute' IN ('lecture_context_reported','general_it_reported','post_only_reported','generated_unverified')
 THEN l.context_reference->>'responseRoute' ELSE 'generated_legacy_unknown' END AS response_route,
 l.context_reference->>'fallbackReason' AS fallback_reason,
 l.context_reference->'referenceEvidence' AS provided_evidence,
 l.context_reference->'reportedEvidenceRecordIds' AS reported_evidence_record_ids,
 l.context_reference->'contextLoadMs' AS context_load_ms,
 l.context_reference->'apiDurationMs' AS api_duration_ms,
 l.context_reference->'queueWaitMs' AS queue_wait_ms,
 l.generation_duration_ms,
 extract(epoch FROM (ap.created_at-hp.created_at))*1000 AS post_to_reply_ms,
 projection.first_receipt_at AS first_projection_receipt_at,
 extract(epoch FROM (projection.first_receipt_at-hp.created_at))*1000 AS post_to_projection_receipt_ms,
 l.context_reference->'contextFreshness' AS context_freshness,
 l.context_reference->>'apiStatus' AS api_status,
 EXISTS(SELECT 1 FROM public.session_attendances a WHERE a.session_id=hp.session_id AND a.participant_id=hp.participant_id AND a.is_primary_analysis AND a.research_consented) AS is_primary_analysis,
 NULL::text AS human_review_status
FROM public.ai_reply_logs l
JOIN public.posts hp ON hp.id=l.human_post_id AND hp.session_id=l.session_id
JOIN public.sessions s ON s.id=l.session_id
LEFT JOIN public.posts ap ON ap.id=l.ai_post_id
LEFT JOIN public.projection_events pe ON pe.human_post_id=hp.id AND pe.session_id=hp.session_id
LEFT JOIN LATERAL (
 SELECT min(r.created_at) AS first_receipt_at FROM public.projection_render_logs r
 WHERE r.session_id=hp.session_id AND r.event_id=pe.id AND r.phase='viewport_entered'
) projection ON true
WHERE hp.author_type='human' AND NOT hp.is_deleted
AND EXISTS(SELECT 1 FROM public.session_attendances a WHERE a.session_id=hp.session_id AND a.participant_id=hp.participant_id AND a.research_consented)
AND NOT coalesce((s.protocol_snapshot->>'exclude_from_analysis')::boolean,false);
CREATE OR REPLACE VIEW public.v_analysis_reply_route_counts AS
SELECT session_id,session_number,mode,prompt_version,response_route,count(*) AS reply_count
FROM public.v_analysis_reply_routes GROUP BY session_id,session_number,mode,prompt_version,response_route;
REVOKE ALL ON public.v_analysis_reply_routes,public.v_analysis_reply_route_counts FROM PUBLIC,anon,authenticated;
GRANT SELECT ON public.v_analysis_reply_routes,public.v_analysis_reply_route_counts TO service_role;
COMMIT;
