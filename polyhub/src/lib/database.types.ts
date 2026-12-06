
export type Json = string | number | boolean | null | { [key: string]: Json | undefined } | Json[]

export type Database = {
  
  "public": {
          Tables: {
            "account_deletion_requests": {
                  Row: {
                    "admin_note": string | null,"id": string,"processed_at": string | null,"processed_by": string | null,"reason": string | null,"requested_at": string,"status": string,"user_id": string | null,"user_label": string | null
                  }
                  ComputedFields: never
                  Insert: {
                    "admin_note"?: string | null,"id"?: string,"processed_at"?: string | null,"processed_by"?: string | null,"reason"?: string | null,"requested_at"?: string,"status"?: string,"user_id"?: string | null,"user_label"?: string | null
                  }
                  Update: {
                    "admin_note"?: string | null,"id"?: string,"processed_at"?: string | null,"processed_by"?: string | null,"reason"?: string | null,"requested_at"?: string,"status"?: string,"user_id"?: string | null,"user_label"?: string | null
                  }
                  Relationships: [
                    {
      foreignKeyName: "account_deletion_requests_processed_by_fkey"
      columns: ["processed_by"]
isOneToOne: false
      referencedRelation: "profiles"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "account_deletion_requests_user_id_fkey"
      columns: ["user_id"]
isOneToOne: true
      referencedRelation: "profiles"
      referencedColumns: ["id"]
    }
                  ]
                },"analytics_daily": {
                  Row: {
                    "day": string,"path": string,"views": number
                  }
                  ComputedFields: never
                  Insert: {
                    "day"?: string,"path": string,"views"?: number
                  }
                  Update: {
                    "day"?: string,"path"?: string,"views"?: number
                  }
                  Relationships: [
                    
                  ]
                },"app_settings": {
                  Row: {
                    "description": string | null,"key": string,"updated_at": string,"value": NonNullable<Json>
                  }
                  ComputedFields: never
                  Insert: {
                    "description"?: string | null,"key": string,"updated_at"?: string,"value": NonNullable<Json>
                  }
                  Update: {
                    "description"?: string | null,"key"?: string,"updated_at"?: string,"value"?: NonNullable<Json>
                  }
                  Relationships: [
                    
                  ]
                },"blocked_users": {
                  Row: {
                    "blocked_id": string,"blocker_id": string,"created_at": string
                  }
                  ComputedFields: never
                  Insert: {
                    "blocked_id": string,"blocker_id": string,"created_at"?: string
                  }
                  Update: {
                    "blocked_id"?: string,"blocker_id"?: string,"created_at"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "blocked_users_blocked_id_fkey"
      columns: ["blocked_id"]
isOneToOne: false
      referencedRelation: "profiles"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "blocked_users_blocker_id_fkey"
      columns: ["blocker_id"]
isOneToOne: false
      referencedRelation: "profiles"
      referencedColumns: ["id"]
    }
                  ]
                },"bookmarks": {
                  Row: {
                    "created_at": string,"id": string,"important_question_id": string | null,"material_id": string | null,"paper_id": string | null,"user_id": string,"video_id": string | null
                  }
                  ComputedFields: never
                  Insert: {
                    "created_at"?: string,"id"?: string,"important_question_id"?: string | null,"material_id"?: string | null,"paper_id"?: string | null,"user_id": string,"video_id"?: string | null
                  }
                  Update: {
                    "created_at"?: string,"id"?: string,"important_question_id"?: string | null,"material_id"?: string | null,"paper_id"?: string | null,"user_id"?: string,"video_id"?: string | null
                  }
                  Relationships: [
                    {
      foreignKeyName: "bookmarks_important_question_id_fkey"
      columns: ["important_question_id"]
isOneToOne: false
      referencedRelation: "important_questions"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "bookmarks_material_id_fkey"
      columns: ["material_id"]
isOneToOne: false
      referencedRelation: "study_materials"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "bookmarks_paper_id_fkey"
      columns: ["paper_id"]
isOneToOne: false
      referencedRelation: "previous_year_papers"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "bookmarks_user_id_fkey"
      columns: ["user_id"]
isOneToOne: false
      referencedRelation: "profiles"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "bookmarks_video_id_fkey"
      columns: ["video_id"]
isOneToOne: false
      referencedRelation: "educational_videos"
      referencedColumns: ["id"]
    }
                  ]
                },"branches": {
                  Row: {
                    "code": string,"course_id": string,"created_at": string,"id": string,"is_active": boolean,"name": string,"slug": string
                  }
                  ComputedFields: never
                  Insert: {
                    "code": string,"course_id": string,"created_at"?: string,"id"?: string,"is_active"?: boolean,"name": string,"slug": string
                  }
                  Update: {
                    "code"?: string,"course_id"?: string,"created_at"?: string,"id"?: string,"is_active"?: boolean,"name"?: string,"slug"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "branches_course_id_fkey"
      columns: ["course_id"]
isOneToOne: false
      referencedRelation: "courses"
      referencedColumns: ["id"]
    }
                  ]
                },"chat_messages": {
                  Row: {
                    "content": string,"created_at": string,"group_id": string,"hidden_reason": string | null,"id": string,"is_hidden": boolean,"user_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "content": string,"created_at"?: string,"group_id": string,"hidden_reason"?: string | null,"id"?: string,"is_hidden"?: boolean,"user_id": string
                  }
                  Update: {
                    "content"?: string,"created_at"?: string,"group_id"?: string,"hidden_reason"?: string | null,"id"?: string,"is_hidden"?: boolean,"user_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "chat_messages_group_id_fkey"
      columns: ["group_id"]
isOneToOne: false
      referencedRelation: "discussion_groups"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "chat_messages_user_id_fkey"
      columns: ["user_id"]
isOneToOne: false
      referencedRelation: "profiles"
      referencedColumns: ["id"]
    }
                  ]
                },"courses": {
                  Row: {
                    "created_at": string,"description": string | null,"duration_years": number,"id": string,"institution_id": string,"is_active": boolean,"name": string,"short_name": string | null,"slug": string
                  }
                  ComputedFields: never
                  Insert: {
                    "created_at"?: string,"description"?: string | null,"duration_years"?: number,"id"?: string,"institution_id": string,"is_active"?: boolean,"name": string,"short_name"?: string | null,"slug": string
                  }
                  Update: {
                    "created_at"?: string,"description"?: string | null,"duration_years"?: number,"id"?: string,"institution_id"?: string,"is_active"?: boolean,"name"?: string,"short_name"?: string | null,"slug"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "courses_institution_id_fkey"
      columns: ["institution_id"]
isOneToOne: false
      referencedRelation: "institutions"
      referencedColumns: ["id"]
    }
                  ]
                },"discussion_groups": {
                  Row: {
                    "branch_id": string | null,"course_id": string | null,"created_at": string,"description": string | null,"group_type": Database["public"]['Enums']["group_type"],"id": string,"is_active": boolean,"name": string,"semester_id": string | null,"slug": string,"subject_id": string | null
                  }
                  ComputedFields: never
                  Insert: {
                    "branch_id"?: string | null,"course_id"?: string | null,"created_at"?: string,"description"?: string | null,"group_type"?: Database["public"]['Enums']["group_type"],"id"?: string,"is_active"?: boolean,"name": string,"semester_id"?: string | null,"slug": string,"subject_id"?: string | null
                  }
                  Update: {
                    "branch_id"?: string | null,"course_id"?: string | null,"created_at"?: string,"description"?: string | null,"group_type"?: Database["public"]['Enums']["group_type"],"id"?: string,"is_active"?: boolean,"name"?: string,"semester_id"?: string | null,"slug"?: string,"subject_id"?: string | null
                  }
                  Relationships: [
                    {
      foreignKeyName: "discussion_groups_branch_id_fkey"
      columns: ["branch_id"]
isOneToOne: false
      referencedRelation: "branches"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "discussion_groups_course_id_fkey"
      columns: ["course_id"]
isOneToOne: false
      referencedRelation: "courses"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "discussion_groups_semester_id_fkey"
      columns: ["semester_id"]
isOneToOne: false
      referencedRelation: "semesters"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "discussion_groups_subject_id_fkey"
      columns: ["subject_id"]
isOneToOne: false
      referencedRelation: "subjects"
      referencedColumns: ["id"]
    }
                  ]
                },"doubt_answers": {
                  Row: {
                    "body": string,"created_at": string,"hidden_reason": string | null,"id": string,"is_accepted": boolean,"is_hidden": boolean,"question_id": string,"updated_at": string,"user_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "body": string,"created_at"?: string,"hidden_reason"?: string | null,"id"?: string,"is_accepted"?: boolean,"is_hidden"?: boolean,"question_id": string,"updated_at"?: string,"user_id": string
                  }
                  Update: {
                    "body"?: string,"created_at"?: string,"hidden_reason"?: string | null,"id"?: string,"is_accepted"?: boolean,"is_hidden"?: boolean,"question_id"?: string,"updated_at"?: string,"user_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "doubt_answers_question_id_fkey"
      columns: ["question_id"]
isOneToOne: false
      referencedRelation: "doubt_questions"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "doubt_answers_user_id_fkey"
      columns: ["user_id"]
isOneToOne: false
      referencedRelation: "profiles"
      referencedColumns: ["id"]
    }
                  ]
                },"doubt_questions": {
                  Row: {
                    "accepted_answer_id": string | null,"body": string,"branch_id": string | null,"course_id": string | null,"created_at": string,"hidden_reason": string | null,"id": string,"is_hidden": boolean,"is_locked": boolean,"is_resolved": boolean,"semester_id": string | null,"subject_id": string | null,"title": string,"updated_at": string,"user_id": string,"view_count": number
                  }
                  ComputedFields: never
                  Insert: {
                    "accepted_answer_id"?: string | null,"body": string,"branch_id"?: string | null,"course_id"?: string | null,"created_at"?: string,"hidden_reason"?: string | null,"id"?: string,"is_hidden"?: boolean,"is_locked"?: boolean,"is_resolved"?: boolean,"semester_id"?: string | null,"subject_id"?: string | null,"title": string,"updated_at"?: string,"user_id": string,"view_count"?: number
                  }
                  Update: {
                    "accepted_answer_id"?: string | null,"body"?: string,"branch_id"?: string | null,"course_id"?: string | null,"created_at"?: string,"hidden_reason"?: string | null,"id"?: string,"is_hidden"?: boolean,"is_locked"?: boolean,"is_resolved"?: boolean,"semester_id"?: string | null,"subject_id"?: string | null,"title"?: string,"updated_at"?: string,"user_id"?: string,"view_count"?: number
                  }
                  Relationships: [
                    {
      foreignKeyName: "doubt_questions_branch_id_fkey"
      columns: ["branch_id"]
isOneToOne: false
      referencedRelation: "branches"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "doubt_questions_course_id_fkey"
      columns: ["course_id"]
isOneToOne: false
      referencedRelation: "courses"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "doubt_questions_semester_id_fkey"
      columns: ["semester_id"]
isOneToOne: false
      referencedRelation: "semesters"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "doubt_questions_subject_id_fkey"
      columns: ["subject_id"]
isOneToOne: false
      referencedRelation: "subjects"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "doubt_questions_user_id_fkey"
      columns: ["user_id"]
isOneToOne: false
      referencedRelation: "profiles"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "doubts_accepted_answer_fkey"
      columns: ["accepted_answer_id"]
isOneToOne: false
      referencedRelation: "doubt_answers"
      referencedColumns: ["id"]
    }
                  ]
                },"download_records": {
                  Row: {
                    "created_at": string,"id": string,"important_question_id": string | null,"material_id": string | null,"paper_id": string | null,"user_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "created_at"?: string,"id"?: string,"important_question_id"?: string | null,"material_id"?: string | null,"paper_id"?: string | null,"user_id": string
                  }
                  Update: {
                    "created_at"?: string,"id"?: string,"important_question_id"?: string | null,"material_id"?: string | null,"paper_id"?: string | null,"user_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "download_records_important_question_id_fkey"
      columns: ["important_question_id"]
isOneToOne: false
      referencedRelation: "important_questions"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "download_records_material_id_fkey"
      columns: ["material_id"]
isOneToOne: false
      referencedRelation: "study_materials"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "download_records_paper_id_fkey"
      columns: ["paper_id"]
isOneToOne: false
      referencedRelation: "previous_year_papers"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "download_records_user_id_fkey"
      columns: ["user_id"]
isOneToOne: false
      referencedRelation: "profiles"
      referencedColumns: ["id"]
    }
                  ]
                },"educational_videos": {
                  Row: {
                    "admin_note": string | null,"branch_id": string | null,"course_id": string,"created_at": string,"description": string | null,"id": string,"reviewed_at": string | null,"reviewed_by": string | null,"semester_id": string,"status": Database["public"]['Enums']["content_status"],"subject_id": string | null,"submitted_by": string,"title": string,"updated_at": string,"youtube_url": string,"youtube_video_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "admin_note"?: string | null,"branch_id"?: string | null,"course_id": string,"created_at"?: string,"description"?: string | null,"id"?: string,"reviewed_at"?: string | null,"reviewed_by"?: string | null,"semester_id": string,"status"?: Database["public"]['Enums']["content_status"],"subject_id"?: string | null,"submitted_by": string,"title": string,"updated_at"?: string,"youtube_url": string,"youtube_video_id": string
                  }
                  Update: {
                    "admin_note"?: string | null,"branch_id"?: string | null,"course_id"?: string,"created_at"?: string,"description"?: string | null,"id"?: string,"reviewed_at"?: string | null,"reviewed_by"?: string | null,"semester_id"?: string,"status"?: Database["public"]['Enums']["content_status"],"subject_id"?: string | null,"submitted_by"?: string,"title"?: string,"updated_at"?: string,"youtube_url"?: string,"youtube_video_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "educational_videos_branch_id_fkey"
      columns: ["branch_id"]
isOneToOne: false
      referencedRelation: "branches"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "educational_videos_course_id_fkey"
      columns: ["course_id"]
isOneToOne: false
      referencedRelation: "courses"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "educational_videos_reviewed_by_fkey"
      columns: ["reviewed_by"]
isOneToOne: false
      referencedRelation: "profiles"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "educational_videos_semester_id_fkey"
      columns: ["semester_id"]
isOneToOne: false
      referencedRelation: "semesters"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "educational_videos_subject_id_fkey"
      columns: ["subject_id"]
isOneToOne: false
      referencedRelation: "subjects"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "educational_videos_submitted_by_fkey"
      columns: ["submitted_by"]
isOneToOne: false
      referencedRelation: "profiles"
      referencedColumns: ["id"]
    }
                  ]
                },"group_memberships": {
                  Row: {
                    "group_id": string,"joined_at": string,"user_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "group_id": string,"joined_at"?: string,"user_id": string
                  }
                  Update: {
                    "group_id"?: string,"joined_at"?: string,"user_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "group_memberships_group_id_fkey"
      columns: ["group_id"]
isOneToOne: false
      referencedRelation: "discussion_groups"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "group_memberships_user_id_fkey"
      columns: ["user_id"]
isOneToOne: false
      referencedRelation: "profiles"
      referencedColumns: ["id"]
    }
                  ]
                },"important_questions": {
                  Row: {
                    "academic_year": string | null,"applicable_branch_ids": string[] | null,"approved_at": string,"approved_by": string | null,"branch_id": string | null,"content": string | null,"contributor_id": string | null,"contributor_name": string | null,"course_id": string,"created_at": string,"dedup_key": string | null,"description": string | null,"download_count": number,"file_hash": string | null,"file_name": string | null,"file_path": string | null,"file_size": number | null,"id": string,"ingestion_source": string | null,"is_premium": boolean,"is_published": boolean,"is_verified": boolean,"mime_type": string | null,"official_source_url": string | null,"page_count": number | null,"revision": string,"semester_id": string,"source_index_url": string | null,"source_url": string | null,"subject_code": string | null,"subject_id": string | null,"submission_id": string | null,"synced_at": string | null,"title": string,"updated_at": string
                  }
                  ComputedFields: never
                  Insert: {
                    "academic_year"?: string | null,"applicable_branch_ids"?: string[] | null,"approved_at"?: string,"approved_by"?: string | null,"branch_id"?: string | null,"content"?: string | null,"contributor_id"?: string | null,"contributor_name"?: string | null,"course_id": string,"created_at"?: string,"dedup_key"?: string | null,"description"?: string | null,"download_count"?: number,"file_hash"?: string | null,"file_name"?: string | null,"file_path"?: string | null,"file_size"?: number | null,"id"?: string,"ingestion_source"?: string | null,"is_premium"?: boolean,"is_published"?: boolean,"is_verified"?: boolean,"mime_type"?: string | null,"official_source_url"?: string | null,"page_count"?: number | null,"revision"?: string,"semester_id": string,"source_index_url"?: string | null,"source_url"?: string | null,"subject_code"?: string | null,"subject_id"?: string | null,"submission_id"?: string | null,"synced_at"?: string | null,"title": string,"updated_at"?: string
                  }
                  Update: {
                    "academic_year"?: string | null,"applicable_branch_ids"?: string[] | null,"approved_at"?: string,"approved_by"?: string | null,"branch_id"?: string | null,"content"?: string | null,"contributor_id"?: string | null,"contributor_name"?: string | null,"course_id": string,"created_at"?: string,"dedup_key"?: string | null,"description"?: string | null,"download_count"?: number,"file_hash"?: string | null,"file_name"?: string | null,"file_path"?: string | null,"file_size"?: number | null,"id"?: string,"ingestion_source"?: string | null,"is_premium"?: boolean,"is_published"?: boolean,"is_verified"?: boolean,"mime_type"?: string | null,"official_source_url"?: string | null,"page_count"?: number | null,"revision"?: string,"semester_id": string,"source_index_url"?: string | null,"source_url"?: string | null,"subject_code"?: string | null,"subject_id"?: string | null,"submission_id"?: string | null,"synced_at"?: string | null,"title": string,"updated_at"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "important_questions_approved_by_fkey"
      columns: ["approved_by"]
isOneToOne: false
      referencedRelation: "profiles"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "important_questions_branch_id_fkey"
      columns: ["branch_id"]
isOneToOne: false
      referencedRelation: "branches"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "important_questions_contributor_id_fkey"
      columns: ["contributor_id"]
isOneToOne: false
      referencedRelation: "profiles"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "important_questions_course_id_fkey"
      columns: ["course_id"]
isOneToOne: false
      referencedRelation: "courses"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "important_questions_semester_id_fkey"
      columns: ["semester_id"]
isOneToOne: false
      referencedRelation: "semesters"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "important_questions_subject_id_fkey"
      columns: ["subject_id"]
isOneToOne: false
      referencedRelation: "subjects"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "important_questions_submission_id_fkey"
      columns: ["submission_id"]
isOneToOne: true
      referencedRelation: "student_submissions"
      referencedColumns: ["id"]
    }
                  ]
                },"institutions": {
                  Row: {
                    "created_at": string,"description": string | null,"id": string,"is_active": boolean,"name": string,"slug": string
                  }
                  ComputedFields: never
                  Insert: {
                    "created_at"?: string,"description"?: string | null,"id"?: string,"is_active"?: boolean,"name": string,"slug": string
                  }
                  Update: {
                    "created_at"?: string,"description"?: string | null,"id"?: string,"is_active"?: boolean,"name"?: string,"slug"?: string
                  }
                  Relationships: [
                    
                  ]
                },"moderation_logs": {
                  Row: {
                    "action": string,"actor_id": string | null,"created_at": string,"details": NonNullable<Json>,"id": string,"target_id": string | null,"target_type": string
                  }
                  ComputedFields: never
                  Insert: {
                    "action": string,"actor_id"?: string | null,"created_at"?: string,"details"?: NonNullable<Json>,"id"?: string,"target_id"?: string | null,"target_type": string
                  }
                  Update: {
                    "action"?: string,"actor_id"?: string | null,"created_at"?: string,"details"?: NonNullable<Json>,"id"?: string,"target_id"?: string | null,"target_type"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "moderation_logs_actor_id_fkey"
      columns: ["actor_id"]
isOneToOne: false
      referencedRelation: "profiles"
      referencedColumns: ["id"]
    }
                  ]
                },"notification_sync_auth": {
                  Row: {
                    "id": boolean,"secret_hash": string,"updated_at": string
                  }
                  ComputedFields: never
                  Insert: {
                    "id"?: boolean,"secret_hash": string,"updated_at"?: string
                  }
                  Update: {
                    "id"?: boolean,"secret_hash"?: string,"updated_at"?: string
                  }
                  Relationships: [

                  ]
                },"notification_sync_exclusions": {
                  Row: {
                    "created_at": string,"excluded_by": string | null,"external_id": string,"reason": string | null,"source_name": string,"title": string | null
                  }
                  ComputedFields: never
                  Insert: {
                    "created_at"?: string,"excluded_by"?: string | null,"external_id": string,"reason"?: string | null,"source_name": string,"title"?: string | null
                  }
                  Update: {
                    "created_at"?: string,"excluded_by"?: string | null,"external_id"?: string,"reason"?: string | null,"source_name"?: string,"title"?: string | null
                  }
                  Relationships: [
                    {
      foreignKeyName: "notification_sync_exclusions_excluded_by_fkey"
      columns: ["excluded_by"]
isOneToOne: false
      referencedRelation: "profiles"
      referencedColumns: ["id"]
    }
                  ]
                },"notification_sync_runs": {
                  Row: {
                    "actor_id": string | null,"adopted_count": number,"details": NonNullable<Json>,"duration_ms": number | null,"error_code": string | null,"error_message": string | null,"excluded_count": number,"fetched_count": number,"finished_at": string,"id": string,"inserted_count": number,"pages_fetched": number,"started_at": string,"status": string,"trigger_source": string,"unchanged_count": number,"updated_count": number
                  }
                  ComputedFields: never
                  Insert: {
                    "actor_id"?: string | null,"adopted_count"?: number,"details"?: NonNullable<Json>,"duration_ms"?: number | null,"error_code"?: string | null,"error_message"?: string | null,"excluded_count"?: number,"fetched_count"?: number,"finished_at"?: string,"id"?: string,"inserted_count"?: number,"pages_fetched"?: number,"started_at": string,"status": string,"trigger_source": string,"unchanged_count"?: number,"updated_count"?: number
                  }
                  Update: {
                    "actor_id"?: string | null,"adopted_count"?: number,"details"?: NonNullable<Json>,"duration_ms"?: number | null,"error_code"?: string | null,"error_message"?: string | null,"excluded_count"?: number,"fetched_count"?: number,"finished_at"?: string,"id"?: string,"inserted_count"?: number,"pages_fetched"?: number,"started_at"?: string,"status"?: string,"trigger_source"?: string,"unchanged_count"?: number,"updated_count"?: number
                  }
                  Relationships: [
                    {
      foreignKeyName: "notification_sync_runs_actor_id_fkey"
      columns: ["actor_id"]
isOneToOne: false
      referencedRelation: "profiles"
      referencedColumns: ["id"]
    }
                  ]
                },"playlist_items": {
                  Row: {
                    "added_at": string,"playlist_id": string,"position": number,"video_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "added_at"?: string,"playlist_id": string,"position"?: number,"video_id": string
                  }
                  Update: {
                    "added_at"?: string,"playlist_id"?: string,"position"?: number,"video_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "playlist_items_playlist_id_fkey"
      columns: ["playlist_id"]
isOneToOne: false
      referencedRelation: "video_playlists"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "playlist_items_video_id_fkey"
      columns: ["video_id"]
isOneToOne: false
      referencedRelation: "educational_videos"
      referencedColumns: ["id"]
    }
                  ]
                },"previous_year_papers": {
                  Row: {
                    "applicable_branch_ids": string[] | null,"approved_at": string,"approved_by": string | null,"branch_id": string | null,"contributor_id": string | null,"contributor_name": string | null,"course_id": string,"created_at": string,"dedup_key": string | null,"description": string | null,"download_count": number,"exam_session": string,"exam_type": string,"exam_year": number,"file_hash": string | null,"file_name": string,"file_path": string,"file_size": number,"id": string,"ingestion_source": string | null,"is_premium": boolean,"is_published": boolean,"is_verified": boolean,"mime_type": string,"official_source_url": string | null,"page_count": number | null,"revision": string,"semester_id": string,"source_index_url": string | null,"source_url": string | null,"subject_code": string | null,"subject_id": string | null,"submission_id": string | null,"synced_at": string | null,"title": string,"updated_at": string
                  }
                  ComputedFields: never
                  Insert: {
                    "applicable_branch_ids"?: string[] | null,"approved_at"?: string,"approved_by"?: string | null,"branch_id"?: string | null,"contributor_id"?: string | null,"contributor_name"?: string | null,"course_id": string,"created_at"?: string,"dedup_key"?: string | null,"description"?: string | null,"download_count"?: number,"exam_session": string,"exam_type"?: string,"exam_year": number,"file_hash"?: string | null,"file_name": string,"file_path": string,"file_size": number,"id"?: string,"ingestion_source"?: string | null,"is_premium"?: boolean,"is_published"?: boolean,"is_verified"?: boolean,"mime_type"?: string,"official_source_url"?: string | null,"page_count"?: number | null,"revision"?: string,"semester_id": string,"source_index_url"?: string | null,"source_url"?: string | null,"subject_code"?: string | null,"subject_id"?: string | null,"submission_id"?: string | null,"synced_at"?: string | null,"title": string,"updated_at"?: string
                  }
                  Update: {
                    "applicable_branch_ids"?: string[] | null,"approved_at"?: string,"approved_by"?: string | null,"branch_id"?: string | null,"contributor_id"?: string | null,"contributor_name"?: string | null,"course_id": string,"created_at"?: string,"dedup_key"?: string | null,"description"?: string | null,"download_count"?: number,"exam_session": string,"exam_type"?: string,"exam_year": number,"file_hash"?: string | null,"file_name": string,"file_path": string,"file_size": number,"id"?: string,"ingestion_source"?: string | null,"is_premium"?: boolean,"is_published"?: boolean,"is_verified"?: boolean,"mime_type"?: string,"official_source_url"?: string | null,"page_count"?: number | null,"revision"?: string,"semester_id": string,"source_index_url"?: string | null,"source_url"?: string | null,"subject_code"?: string | null,"subject_id"?: string | null,"submission_id"?: string | null,"synced_at"?: string | null,"title": string,"updated_at"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "previous_year_papers_approved_by_fkey"
      columns: ["approved_by"]
isOneToOne: false
      referencedRelation: "profiles"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "previous_year_papers_branch_id_fkey"
      columns: ["branch_id"]
isOneToOne: false
      referencedRelation: "branches"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "previous_year_papers_contributor_id_fkey"
      columns: ["contributor_id"]
isOneToOne: false
      referencedRelation: "profiles"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "previous_year_papers_course_id_fkey"
      columns: ["course_id"]
isOneToOne: false
      referencedRelation: "courses"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "previous_year_papers_semester_id_fkey"
      columns: ["semester_id"]
isOneToOne: false
      referencedRelation: "semesters"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "previous_year_papers_subject_id_fkey"
      columns: ["subject_id"]
isOneToOne: false
      referencedRelation: "subjects"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "previous_year_papers_submission_id_fkey"
      columns: ["submission_id"]
isOneToOne: true
      referencedRelation: "student_submissions"
      referencedColumns: ["id"]
    }
                  ]
                },"profiles": {
                  Row: {
                    "avatar_url": string | null,"branch_id": string | null,"course_id": string | null,"created_at": string,"display_name": string,"id": string,"is_suspended": boolean,"semester": number | null,"show_online": boolean,"updated_at": string,"username": string
                  }
                  ComputedFields: never
                  Insert: {
                    "avatar_url"?: string | null,"branch_id"?: string | null,"course_id"?: string | null,"created_at"?: string,"display_name": string,"id": string,"is_suspended"?: boolean,"semester"?: number | null,"show_online"?: boolean,"updated_at"?: string,"username": string
                  }
                  Update: {
                    "avatar_url"?: string | null,"branch_id"?: string | null,"course_id"?: string | null,"created_at"?: string,"display_name"?: string,"id"?: string,"is_suspended"?: boolean,"semester"?: number | null,"show_online"?: boolean,"updated_at"?: string,"username"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "profiles_branch_id_fkey"
      columns: ["branch_id"]
isOneToOne: false
      referencedRelation: "branches"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "profiles_course_id_fkey"
      columns: ["course_id"]
isOneToOne: false
      referencedRelation: "courses"
      referencedColumns: ["id"]
    }
                  ]
                },"rate_limits": {
                  Row: {
                    "count": number,"key": string,"window_start": string
                  }
                  ComputedFields: never
                  Insert: {
                    "count"?: number,"key": string,"window_start"?: string
                  }
                  Update: {
                    "count"?: number,"key"?: string,"window_start"?: string
                  }
                  Relationships: [
                    
                  ]
                },"revision_schemes": {
                  Row: {
                    "availability": string,"code": string,"effective_from": string,"label": string,"official_documents": NonNullable<Json>,"official_index_url": string,"programme_kind": string,"reference_url": string | null,"short_label": string,"sort_order": number,"summary": string,"updated_at": string
                  }
                  ComputedFields: never
                  Insert: {
                    "availability": string,"code": string,"effective_from": string,"label": string,"official_documents"?: NonNullable<Json>,"official_index_url": string,"programme_kind": string,"reference_url"?: string | null,"short_label": string,"sort_order": number,"summary": string,"updated_at"?: string
                  }
                  Update: {
                    "availability"?: string,"code"?: string,"effective_from"?: string,"label"?: string,"official_documents"?: NonNullable<Json>,"official_index_url"?: string,"programme_kind"?: string,"reference_url"?: string | null,"short_label"?: string,"sort_order"?: number,"summary"?: string,"updated_at"?: string
                  }
                  Relationships: [
                    
                  ]
                },"resource_ingestion_exclusions": {
                  Row: {
                    "created_at": string,"dedup_key": string | null,"excluded_by": string | null,"file_hash": string | null,"id": string,"ingestion_source": string | null,"kind": string | null,"reason": string | null,"source_url": string | null,"title": string | null
                  }
                  ComputedFields: never
                  Insert: {
                    "created_at"?: string,"dedup_key"?: string | null,"excluded_by"?: string | null,"file_hash"?: string | null,"id"?: string,"ingestion_source"?: string | null,"kind"?: string | null,"reason"?: string | null,"source_url"?: string | null,"title"?: string | null
                  }
                  Update: {
                    "created_at"?: string,"dedup_key"?: string | null,"excluded_by"?: string | null,"file_hash"?: string | null,"id"?: string,"ingestion_source"?: string | null,"kind"?: string | null,"reason"?: string | null,"source_url"?: string | null,"title"?: string | null
                  }
                  Relationships: [
                    {
      foreignKeyName: "resource_ingestion_exclusions_excluded_by_fkey"
      columns: ["excluded_by"]
isOneToOne: false
      referencedRelation: "profiles"
      referencedColumns: ["id"]
    }
                  ]
                },"resource_ingestion_items": {
                  Row: {
                    "attempts": number,"created_at": string,"dedup_key": string | null,"details": NonNullable<Json>,"expected_sha256": string | null,"file_hash": string | null,"file_name": string | null,"hint": NonNullable<Json>,"id": string,"ingestion_source": string,"last_attempt_at": string | null,"official_source_url": string | null,"reason": string | null,"resource_id": string | null,"resource_kind": string | null,"revision": string,"source_index_url": string | null,"source_label": string | null,"source_url": string,"status": string,"subject_code": string | null,"submission_id": string | null,"title": string | null,"updated_at": string
                  }
                  ComputedFields: never
                  Insert: {
                    "attempts"?: number,"created_at"?: string,"dedup_key"?: string | null,"details"?: NonNullable<Json>,"expected_sha256"?: string | null,"file_hash"?: string | null,"file_name"?: string | null,"hint"?: NonNullable<Json>,"id"?: string,"ingestion_source": string,"last_attempt_at"?: string | null,"official_source_url"?: string | null,"reason"?: string | null,"resource_id"?: string | null,"resource_kind"?: string | null,"revision"?: string,"source_index_url"?: string | null,"source_label"?: string | null,"source_url": string,"status"?: string,"subject_code"?: string | null,"submission_id"?: string | null,"title"?: string | null,"updated_at"?: string
                  }
                  Update: {
                    "attempts"?: number,"created_at"?: string,"dedup_key"?: string | null,"details"?: NonNullable<Json>,"expected_sha256"?: string | null,"file_hash"?: string | null,"file_name"?: string | null,"hint"?: NonNullable<Json>,"id"?: string,"ingestion_source": string,"last_attempt_at"?: string | null,"official_source_url"?: string | null,"reason"?: string | null,"resource_id"?: string | null,"resource_kind"?: string | null,"revision"?: string,"source_index_url"?: string | null,"source_label"?: string | null,"source_url": string,"status"?: string,"subject_code"?: string | null,"submission_id"?: string | null,"title"?: string | null,"updated_at"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "resource_ingestion_items_submission_id_fkey"
      columns: ["submission_id"]
isOneToOne: false
      referencedRelation: "student_submissions"
      referencedColumns: ["id"]
    }
                  ]
                },"resource_ingestion_runs": {
                  Row: {
                    "actor_id": string | null,"details": NonNullable<Json>,"discovered_count": number,"dry_run": boolean,"duplicate_count": number,"duration_ms": number | null,"error_code": string | null,"error_message": string | null,"examined_count": number,"excluded_count": number,"failed_count": number,"finished_at": string,"id": string,"inserted_count": number,"quarantined_count": number,"queued_count": number,"remaining_count": number,"revision_filter": string | null,"source_filter": string | null,"started_at": string,"status": string,"trigger_source": string
                  }
                  ComputedFields: never
                  Insert: {
                    "actor_id"?: string | null,"details"?: NonNullable<Json>,"discovered_count"?: number,"dry_run"?: boolean,"duplicate_count"?: number,"duration_ms"?: number | null,"error_code"?: string | null,"error_message"?: string | null,"examined_count"?: number,"excluded_count"?: number,"failed_count"?: number,"finished_at"?: string,"id"?: string,"inserted_count"?: number,"quarantined_count"?: number,"queued_count"?: number,"remaining_count"?: number,"revision_filter"?: string | null,"source_filter"?: string | null,"started_at": string,"status": string,"trigger_source": string
                  }
                  Update: {
                    "actor_id"?: string | null,"details"?: NonNullable<Json>,"discovered_count"?: number,"dry_run"?: boolean,"duplicate_count"?: number,"duration_ms"?: number | null,"error_code"?: string | null,"error_message"?: string | null,"examined_count"?: number,"excluded_count"?: number,"failed_count"?: number,"finished_at"?: string,"id"?: string,"inserted_count"?: number,"quarantined_count"?: number,"queued_count"?: number,"remaining_count"?: number,"revision_filter"?: string | null,"source_filter"?: string | null,"started_at": string,"status": string,"trigger_source": string
                  }
                  Relationships: [
                    {
      foreignKeyName: "resource_ingestion_runs_actor_id_fkey"
      columns: ["actor_id"]
isOneToOne: false
      referencedRelation: "profiles"
      referencedColumns: ["id"]
    }
                  ]
                },"reports": {
                  Row: {
                    "created_at": string,"details": string | null,"id": string,"reason": Database["public"]['Enums']["report_reason"],"reporter_id": string,"resolution_note": string | null,"resolved_at": string | null,"resolved_by": string | null,"status": Database["public"]['Enums']["report_status"],"target_id": string,"target_type": Database["public"]['Enums']["report_target"]
                  }
                  ComputedFields: never
                  Insert: {
                    "created_at"?: string,"details"?: string | null,"id"?: string,"reason": Database["public"]['Enums']["report_reason"],"reporter_id": string,"resolution_note"?: string | null,"resolved_at"?: string | null,"resolved_by"?: string | null,"status"?: Database["public"]['Enums']["report_status"],"target_id": string,"target_type": Database["public"]['Enums']["report_target"]
                  }
                  Update: {
                    "created_at"?: string,"details"?: string | null,"id"?: string,"reason"?: Database["public"]['Enums']["report_reason"],"reporter_id"?: string,"resolution_note"?: string | null,"resolved_at"?: string | null,"resolved_by"?: string | null,"status"?: Database["public"]['Enums']["report_status"],"target_id"?: string,"target_type"?: Database["public"]['Enums']["report_target"]
                  }
                  Relationships: [
                    {
      foreignKeyName: "reports_reporter_id_fkey"
      columns: ["reporter_id"]
isOneToOne: false
      referencedRelation: "profiles"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "reports_resolved_by_fkey"
      columns: ["resolved_by"]
isOneToOne: false
      referencedRelation: "profiles"
      referencedColumns: ["id"]
    }
                  ]
                },"semesters": {
                  Row: {
                    "course_id": string,"created_at": string,"id": string,"is_active": boolean,"name": string,"number": number
                  }
                  ComputedFields: never
                  Insert: {
                    "course_id": string,"created_at"?: string,"id"?: string,"is_active"?: boolean,"name": string,"number": number
                  }
                  Update: {
                    "course_id"?: string,"created_at"?: string,"id"?: string,"is_active"?: boolean,"name"?: string,"number"?: number
                  }
                  Relationships: [
                    {
      foreignKeyName: "semesters_course_id_fkey"
      columns: ["course_id"]
isOneToOne: false
      referencedRelation: "courses"
      referencedColumns: ["id"]
    }
                  ]
                },"student_submissions": {
                  Row: {
                    "academic_year": string | null,"admin_note": string | null,"analysis": NonNullable<Json>,"applicable_branch_ids": string[] | null,"branch_id": string | null,"course_id": string,"created_at": string,"description": string | null,"exam_session": string | null,"extracted_text": string | null,"file_hash": string | null,"file_name": string | null,"file_path": string | null,"file_size": number | null,"id": string,"material_type": Database["public"]['Enums']["material_type"],"mime_type": string | null,"page_count": number | null,"published_id": string | null,"published_kind": string | null,"reviewed_at": string | null,"reviewed_by": string | null,"revision": string,"semester_id": string,"show_contributor": boolean,"status": Database["public"]['Enums']["submission_status"],"subject_code_text": string | null,"subject_id": string | null,"text_content": string | null,"title": string,"updated_at": string,"user_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "academic_year"?: string | null,"admin_note"?: string | null,"analysis"?: NonNullable<Json>,"applicable_branch_ids"?: string[] | null,"branch_id"?: string | null,"course_id": string,"created_at"?: string,"description"?: string | null,"exam_session"?: string | null,"extracted_text"?: string | null,"file_hash"?: string | null,"file_name"?: string | null,"file_path"?: string | null,"file_size"?: number | null,"id"?: string,"material_type": Database["public"]['Enums']["material_type"],"mime_type"?: string | null,"page_count"?: number | null,"published_id"?: string | null,"published_kind"?: string | null,"reviewed_at"?: string | null,"reviewed_by"?: string | null,"revision"?: string,"semester_id": string,"show_contributor"?: boolean,"status"?: Database["public"]['Enums']["submission_status"],"subject_code_text"?: string | null,"subject_id"?: string | null,"text_content"?: string | null,"title": string,"updated_at"?: string,"user_id": string
                  }
                  Update: {
                    "academic_year"?: string | null,"admin_note"?: string | null,"analysis"?: NonNullable<Json>,"applicable_branch_ids"?: string[] | null,"branch_id"?: string | null,"course_id"?: string,"created_at"?: string,"description"?: string | null,"exam_session"?: string | null,"extracted_text"?: string | null,"file_hash"?: string | null,"file_name"?: string | null,"file_path"?: string | null,"file_size"?: number | null,"id"?: string,"material_type"?: Database["public"]['Enums']["material_type"],"mime_type"?: string | null,"page_count"?: number | null,"published_id"?: string | null,"published_kind"?: string | null,"reviewed_at"?: string | null,"reviewed_by"?: string | null,"revision"?: string,"semester_id"?: string,"show_contributor"?: boolean,"status"?: Database["public"]['Enums']["submission_status"],"subject_code_text"?: string | null,"subject_id"?: string | null,"text_content"?: string | null,"title"?: string,"updated_at"?: string,"user_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "student_submissions_branch_id_fkey"
      columns: ["branch_id"]
isOneToOne: false
      referencedRelation: "branches"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "student_submissions_course_id_fkey"
      columns: ["course_id"]
isOneToOne: false
      referencedRelation: "courses"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "student_submissions_reviewed_by_fkey"
      columns: ["reviewed_by"]
isOneToOne: false
      referencedRelation: "profiles"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "student_submissions_semester_id_fkey"
      columns: ["semester_id"]
isOneToOne: false
      referencedRelation: "semesters"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "student_submissions_subject_id_fkey"
      columns: ["subject_id"]
isOneToOne: false
      referencedRelation: "subjects"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "student_submissions_user_id_fkey"
      columns: ["user_id"]
isOneToOne: false
      referencedRelation: "profiles"
      referencedColumns: ["id"]
    }
                  ]
                },"study_materials": {
                  Row: {
                    "academic_year": string | null,"applicable_branch_ids": string[] | null,"approved_at": string,"approved_by": string | null,"branch_id": string | null,"contributor_id": string | null,"contributor_name": string | null,"course_id": string,"created_at": string,"dedup_key": string | null,"description": string | null,"download_count": number,"file_hash": string | null,"file_name": string,"file_path": string,"file_size": number,"id": string,"ingestion_source": string | null,"is_premium": boolean,"is_published": boolean,"is_verified": boolean,"material_type": Database["public"]['Enums']["material_type"],"mime_type": string,"official_source_url": string | null,"page_count": number | null,"revision": string,"semester_id": string,"source_index_url": string | null,"source_url": string | null,"subject_code": string | null,"subject_id": string | null,"submission_id": string | null,"synced_at": string | null,"title": string,"updated_at": string
                  }
                  ComputedFields: never
                  Insert: {
                    "academic_year"?: string | null,"applicable_branch_ids"?: string[] | null,"approved_at"?: string,"approved_by"?: string | null,"branch_id"?: string | null,"contributor_id"?: string | null,"contributor_name"?: string | null,"course_id": string,"created_at"?: string,"dedup_key"?: string | null,"description"?: string | null,"download_count"?: number,"file_hash"?: string | null,"file_name": string,"file_path": string,"file_size": number,"id"?: string,"ingestion_source"?: string | null,"is_premium"?: boolean,"is_published"?: boolean,"is_verified"?: boolean,"material_type": Database["public"]['Enums']["material_type"],"mime_type"?: string,"official_source_url"?: string | null,"page_count"?: number | null,"revision"?: string,"semester_id": string,"source_index_url"?: string | null,"source_url"?: string | null,"subject_code"?: string | null,"subject_id"?: string | null,"submission_id"?: string | null,"synced_at"?: string | null,"title": string,"updated_at"?: string
                  }
                  Update: {
                    "academic_year"?: string | null,"applicable_branch_ids"?: string[] | null,"approved_at"?: string,"approved_by"?: string | null,"branch_id"?: string | null,"contributor_id"?: string | null,"contributor_name"?: string | null,"course_id": string,"created_at"?: string,"dedup_key"?: string | null,"description"?: string | null,"download_count"?: number,"file_hash"?: string | null,"file_name": string,"file_path": string,"file_size": number,"id"?: string,"ingestion_source"?: string | null,"is_premium"?: boolean,"is_published"?: boolean,"is_verified"?: boolean,"material_type": Database["public"]['Enums']["material_type"],"mime_type"?: string,"official_source_url"?: string | null,"page_count"?: number | null,"revision"?: string,"semester_id": string,"source_index_url"?: string | null,"source_url"?: string | null,"subject_code"?: string | null,"subject_id"?: string | null,"submission_id"?: string | null,"synced_at"?: string | null,"title": string,"updated_at"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "study_materials_approved_by_fkey"
      columns: ["approved_by"]
isOneToOne: false
      referencedRelation: "profiles"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "study_materials_branch_id_fkey"
      columns: ["branch_id"]
isOneToOne: false
      referencedRelation: "branches"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "study_materials_contributor_id_fkey"
      columns: ["contributor_id"]
isOneToOne: false
      referencedRelation: "profiles"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "study_materials_course_id_fkey"
      columns: ["course_id"]
isOneToOne: false
      referencedRelation: "courses"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "study_materials_semester_id_fkey"
      columns: ["semester_id"]
isOneToOne: false
      referencedRelation: "semesters"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "study_materials_subject_id_fkey"
      columns: ["subject_id"]
isOneToOne: false
      referencedRelation: "subjects"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "study_materials_submission_id_fkey"
      columns: ["submission_id"]
isOneToOne: true
      referencedRelation: "student_submissions"
      referencedColumns: ["id"]
    }
                  ]
                },"subjects": {
                  Row: {
                    "applicable_branch_ids": string[] | null,"branch_id": string | null,"code": string,"course_id": string,"created_at": string,"id": string,"is_active": boolean,"name": string,"revision": string,"semester_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "applicable_branch_ids"?: string[] | null,"branch_id"?: string | null,"code": string,"course_id": string,"created_at"?: string,"id"?: string,"is_active"?: boolean,"name": string,"revision"?: string,"semester_id": string
                  }
                  Update: {
                    "applicable_branch_ids"?: string[] | null,"branch_id"?: string | null,"code"?: string,"course_id"?: string,"created_at"?: string,"id"?: string,"is_active"?: boolean,"name"?: string,"revision"?: string,"semester_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "subjects_branch_id_fkey"
      columns: ["branch_id"]
isOneToOne: false
      referencedRelation: "branches"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "subjects_course_id_fkey"
      columns: ["course_id"]
isOneToOne: false
      referencedRelation: "courses"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "subjects_semester_id_fkey"
      columns: ["semester_id"]
isOneToOne: false
      referencedRelation: "semesters"
      referencedColumns: ["id"]
    }
                  ]
                },"university_notifications": {
                  Row: {
                    "admin_note": string | null,"body": string | null,"category": Database["public"]['Enums']["notification_category"],"content_hash": string | null,"created_at": string,"external_id": string | null,"id": string,"is_official": boolean,"published_on": string | null,"reference_no": string | null,"source_name": string,"source_url": string,"status": Database["public"]['Enums']["content_status"],"submitted_by": string | null,"synced_at": string | null,"title": string,"updated_at": string,"upstream_type": string | null,"verified_at": string | null,"verified_by": string | null
                  }
                  ComputedFields: never
                  Insert: {
                    "admin_note"?: string | null,"body"?: string | null,"category"?: Database["public"]['Enums']["notification_category"],"content_hash"?: string | null,"created_at"?: string,"external_id"?: string | null,"id"?: string,"is_official"?: boolean,"published_on"?: string | null,"reference_no"?: string | null,"source_name"?: string,"source_url": string,"status"?: Database["public"]['Enums']["content_status"],"submitted_by"?: string | null,"synced_at"?: string | null,"title": string,"updated_at"?: string,"upstream_type"?: string | null,"verified_at"?: string | null,"verified_by"?: string | null
                  }
                  Update: {
                    "admin_note"?: string | null,"body"?: string | null,"category"?: Database["public"]['Enums']["notification_category"],"content_hash"?: string | null,"created_at"?: string,"external_id"?: string | null,"id"?: string,"is_official"?: boolean,"published_on"?: string | null,"reference_no"?: string | null,"source_name"?: string,"source_url"?: string,"status"?: Database["public"]['Enums']["content_status"],"submitted_by"?: string | null,"synced_at"?: string | null,"title"?: string,"updated_at"?: string,"upstream_type"?: string | null,"verified_at"?: string | null,"verified_by"?: string | null
                  }
                  Relationships: [
                    {
      foreignKeyName: "university_notifications_submitted_by_fkey"
      columns: ["submitted_by"]
isOneToOne: false
      referencedRelation: "profiles"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "university_notifications_verified_by_fkey"
      columns: ["verified_by"]
isOneToOne: false
      referencedRelation: "profiles"
      referencedColumns: ["id"]
    }
                  ]
                },"user_notifications": {
                  Row: {
                    "body": string | null,"created_at": string,"id": string,"is_read": boolean,"link": string | null,"title": string,"type": string,"user_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "body"?: string | null,"created_at"?: string,"id"?: string,"is_read"?: boolean,"link"?: string | null,"title": string,"type": string,"user_id": string
                  }
                  Update: {
                    "body"?: string | null,"created_at"?: string,"id"?: string,"is_read"?: boolean,"link"?: string | null,"title"?: string,"type"?: string,"user_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "user_notifications_user_id_fkey"
      columns: ["user_id"]
isOneToOne: false
      referencedRelation: "profiles"
      referencedColumns: ["id"]
    }
                  ]
                },"user_roles": {
                  Row: {
                    "assigned_at": string,"assigned_by": string | null,"role": Database["public"]['Enums']["app_role"],"user_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "assigned_at"?: string,"assigned_by"?: string | null,"role"?: Database["public"]['Enums']["app_role"],"user_id": string
                  }
                  Update: {
                    "assigned_at"?: string,"assigned_by"?: string | null,"role"?: Database["public"]['Enums']["app_role"],"user_id"?: string
                  }
                  Relationships: [
                    
                  ]
                },"video_playlists": {
                  Row: {
                    "branch_id": string | null,"course_id": string | null,"created_at": string,"created_by": string,"description": string | null,"id": string,"is_public": boolean,"semester_id": string | null,"subject_id": string | null,"title": string,"updated_at": string
                  }
                  ComputedFields: never
                  Insert: {
                    "branch_id"?: string | null,"course_id"?: string | null,"created_at"?: string,"created_by": string,"description"?: string | null,"id"?: string,"is_public"?: boolean,"semester_id"?: string | null,"subject_id"?: string | null,"title": string,"updated_at"?: string
                  }
                  Update: {
                    "branch_id"?: string | null,"course_id"?: string | null,"created_at"?: string,"created_by"?: string,"description"?: string | null,"id"?: string,"is_public"?: boolean,"semester_id"?: string | null,"subject_id"?: string | null,"title"?: string,"updated_at"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "video_playlists_branch_id_fkey"
      columns: ["branch_id"]
isOneToOne: false
      referencedRelation: "branches"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "video_playlists_course_id_fkey"
      columns: ["course_id"]
isOneToOne: false
      referencedRelation: "courses"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "video_playlists_created_by_fkey"
      columns: ["created_by"]
isOneToOne: false
      referencedRelation: "profiles"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "video_playlists_semester_id_fkey"
      columns: ["semester_id"]
isOneToOne: false
      referencedRelation: "semesters"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "video_playlists_subject_id_fkey"
      columns: ["subject_id"]
isOneToOne: false
      referencedRelation: "subjects"
      referencedColumns: ["id"]
    }
                  ]
                }
          }
          Views: {
            [_ in never]: never
          }
          Functions: {
            "accept_doubt_answer":
{ Args: { "p_answer_id": string }; Returns: undefined
                           },
"admin_allow_resource_ingestion":
{ Args: { "p_exclusion_id"?: string,"p_item_id"?: string }; Returns: undefined
                           },
"admin_approve_submission":
{ Args: { "p_overrides"?: Json,"p_public_file_path"?: string,"p_submission_id": string }; Returns: Json
                           },
"admin_complete_deletion_request":
{ Args: { "p_note"?: string,"p_request_id": string }; Returns: undefined
                           },
"admin_dashboard_stats":
{ Args: Record<PropertyKey, never>; Returns: Json
                           },
"admin_moderate_content":
{ Args: { "p_action": string,"p_reason"?: string,"p_target_id": string,"p_target_type": string }; Returns: undefined
                           },
"admin_resolve_report":
{ Args: { "p_hide_content"?: boolean,"p_note"?: string,"p_report_id": string,"p_status": string }; Returns: undefined
                           },
"admin_review_notification":
{ Args: { "p_action": string,"p_note"?: string,"p_notification_id": string }; Returns: undefined
                           },
"admin_review_submission":
{ Args: { "p_action": string,"p_note"?: string,"p_submission_id": string }; Returns: undefined
                           },
"admin_review_video":
{ Args: { "p_action": string,"p_note"?: string,"p_video_id": string }; Returns: undefined
                           },
"admin_set_resource_published":
{ Args: { "p_id": string,"p_kind": string,"p_published": boolean,"p_reason"?: string }; Returns: undefined
                           },
"admin_set_user_role":
{ Args: { "p_role": Database["public"]['Enums']["app_role"],"p_user_id": string }; Returns: undefined
                           },
"admin_set_user_suspended":
{ Args: { "p_reason"?: string,"p_suspended": boolean,"p_user_id": string }; Returns: undefined
                           },
"admin_storage_usage":
{ Args: Record<PropertyKey, never>; Returns: {
              "bucket": string,"bytes": number,"objects": number
            }[]
                           },
"assert_rate_limit":
{ Args: { "p_action": string,"p_limit": number,"p_window_seconds": number }; Returns: undefined
                           },
"cancel_account_deletion":
{ Args: Record<PropertyKey, never>; Returns: undefined
                           },
"check_duplicate_hash":
{ Args: { "p_hash": string }; Returns: Json
                           },
"check_rate_limit":
{ Args: { "p_action": string,"p_limit": number,"p_window_seconds": number }; Returns: boolean
                           },
"current_app_role":
{ Args: Record<PropertyKey, never>; Returns: Database["public"]['Enums']["app_role"]
                           },
"get_video_authors":
{ Args: { "p_ids": (string)[] }; Returns: {
              "display_name": string,"video_id": string
            }[]
                           },
"global_search":
{ Args: { "p_limit"?: number,"p_query": string }; Returns: {
              "branch_name": string,"created_at": string,"id": string,"kind": string,"semester_number": number,"subject_code": string,"subtitle": string,"title": string,"url": string
            }[]
                           },
"ingest_sbte_notifications":
{ Args: { "p_items": Json,"p_run": Json,"p_sync_secret"?: string }; Returns: Json
                           },
"increment_doubt_view":
{ Args: { "p_question_id": string }; Returns: undefined
                           },
"ingestion_norm_text":
{ Args: { "p_value": string }; Returns: string
                           },
"ingestion_url_allowed":
{ Args: { "p_url": string }; Returns: boolean
                           },
"is_active_user":
{ Args: Record<PropertyKey, never>; Returns: boolean
                           },
"is_admin":
{ Args: Record<PropertyKey, never>; Returns: boolean
                           },
"is_internal":
{ Args: Record<PropertyKey, never>; Returns: boolean
                           },
"is_super_admin":
{ Args: Record<PropertyKey, never>; Returns: boolean
                           },
"is_username_available":
{ Args: { "p_username": string }; Returns: boolean
                           },
"mark_all_notifications_read":
{ Args: Record<PropertyKey, never>; Returns: undefined
                           },
"notification_sync_secret_matches":
{ Args: { "p_secret": string }; Returns: boolean
                           },
"notification_sync_status":
{ Args: { "p_sync_secret"?: string }; Returns: Json
                           },
"record_download":
{ Args: { "p_id": string,"p_kind": string }; Returns: undefined
                           },
"request_account_deletion":
{ Args: { "p_reason"?: string }; Returns: undefined
                           },
"sitttr_official_url_allowed":
{ Args: { "p_url": string }; Returns: boolean
                           },
"resource_ingestion_commit":
{ Args: { "p_items": Json,"p_run": Json,"p_sync_secret"?: string }; Returns: Json
                           },
"resource_ingestion_plan":
{ Args: { "p_candidates": Json,"p_dry_run"?: boolean,"p_force"?: boolean,"p_limit"?: number,"p_revision"?: string,"p_source"?: string,"p_sync_secret"?: string }; Returns: Json
                           },
"resource_ingestion_status":
{ Args: { "p_sync_secret"?: string }; Returns: Json
                           },
"track_page_view":
{ Args: { "p_path": string }; Returns: undefined
                           },
"try_smallint":
{ Args: { "p": string }; Returns: number
                           },
"try_uuid":
{ Args: { "p": string }; Returns: string
                           }
          }
          Enums: {
            "app_role": "student"|"moderator"|"super_admin","content_status": "pending"|"approved"|"rejected","group_type": "general"|"semester"|"subject","material_type": "study_notes"|"pdf_notes"|"short_notes"|"important_questions"|"reference_material"|"exam_preparation"|"question_paper"|"syllabus"|"lab_manual","notification_category": "exam_notification"|"timetable"|"results"|"registration_deadline"|"circular"|"supplementary"|"other","report_reason": "spam"|"harassment"|"inappropriate"|"copyright"|"misinformation"|"other","report_status": "open"|"in_review"|"resolved"|"dismissed","report_target": "chat_message"|"doubt_question"|"doubt_answer"|"material"|"paper"|"important_question"|"video"|"notification"|"user","submission_status": "pending"|"approved"|"rejected"|"needs_correction"|"reported"
          }
          CompositeTypes: {
            [_ in never]: never
          }
        }
}

type DatabaseWithoutInternals = Omit<Database, '__InternalSupabase'>

type DefaultSchema = DatabaseWithoutInternals[Extract<keyof Database, "public">]

export type Tables<
  DefaultSchemaTableNameOrOptions extends
    | keyof (DefaultSchema["Tables"] & DefaultSchema["Views"])
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
        DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])
    : never = never
> = DefaultSchemaTableNameOrOptions extends { schema: keyof DatabaseWithoutInternals }
  ? (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
      DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])[TableName] extends {
      Row: infer R
    }
    ? R
    : never
  : DefaultSchemaTableNameOrOptions extends keyof (DefaultSchema["Tables"] & DefaultSchema["Views"])
  ? (DefaultSchema["Tables"] & DefaultSchema["Views"])[DefaultSchemaTableNameOrOptions] extends {
      Row: infer R
    }
    ? R
    : never
  : never

export type TablesInsert<
  DefaultSchemaTableNameOrOptions extends
    | keyof DefaultSchema["Tables"]
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never = never
> = DefaultSchemaTableNameOrOptions extends { schema: keyof DatabaseWithoutInternals }
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Insert: infer I
    }
    ? I
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
  ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
      Insert: infer I
    }
    ? I
    : never
  : never

export type TablesUpdate<
  DefaultSchemaTableNameOrOptions extends
    | keyof DefaultSchema["Tables"]
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never = never
> = DefaultSchemaTableNameOrOptions extends { schema: keyof DatabaseWithoutInternals }
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Update: infer U
    }
    ? U
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
  ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
      Update: infer U
    }
    ? U
    : never
  : never

export type Enums<
  DefaultSchemaEnumNameOrOptions extends
    | keyof DefaultSchema["Enums"]
    | { schema: keyof DatabaseWithoutInternals },
  EnumName extends DefaultSchemaEnumNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"]
    : never = never
> = DefaultSchemaEnumNameOrOptions extends { schema: keyof DatabaseWithoutInternals }
  ? DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"][EnumName]
  : DefaultSchemaEnumNameOrOptions extends keyof DefaultSchema["Enums"]
  ? DefaultSchema["Enums"][DefaultSchemaEnumNameOrOptions]
  : never

export type CompositeTypes<
  PublicCompositeTypeNameOrOptions extends
    | keyof DefaultSchema["CompositeTypes"]
    | { schema: keyof DatabaseWithoutInternals },
  CompositeTypeName extends PublicCompositeTypeNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"]
    : never = never
> = PublicCompositeTypeNameOrOptions extends { schema: keyof DatabaseWithoutInternals }
  ? DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"][CompositeTypeName]
  : PublicCompositeTypeNameOrOptions extends keyof DefaultSchema["CompositeTypes"]
  ? DefaultSchema["CompositeTypes"][PublicCompositeTypeNameOrOptions]
  : never

export const Constants = {
  "public": {
          Enums: {
            "app_role": ["student", "moderator", "super_admin"],"content_status": ["pending", "approved", "rejected"],"group_type": ["general", "semester", "subject"],"material_type": ["study_notes", "pdf_notes", "short_notes", "important_questions", "reference_material", "exam_preparation", "question_paper", "syllabus", "lab_manual"],"notification_category": ["exam_notification", "timetable", "results", "registration_deadline", "circular", "supplementary", "other"],"report_reason": ["spam", "harassment", "inappropriate", "copyright", "misinformation", "other"],"report_status": ["open", "in_review", "resolved", "dismissed"],"report_target": ["chat_message", "doubt_question", "doubt_answer", "material", "paper", "important_question", "video", "notification", "user"],"submission_status": ["pending", "approved", "rejected", "needs_correction", "reported"]
          }
        }
} as const
