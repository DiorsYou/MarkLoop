import type { WorkbenchMessages } from './workbench.zh-CN';

export const workbenchEn: WorkbenchMessages = {
  // Card renderers (renderers.ts)
  'renderer.markdown.label': 'Study Note',
  'renderer.markdown.short': 'Note',
  'renderer.interactive.label': 'Interactive Card',
  'renderer.interactive.short': 'Interactive',
  'renderer.video.label': 'Video Companion',
  'renderer.video.short': 'Video',
  'renderer.quiz.label': 'Quick Quiz',
  'renderer.quiz.short': 'Quiz',
  'renderer.pdf.label': 'PDF Reader',
  'renderer.pdf.short': 'PDF',

  // Revision popover (CardRevisionPopover.tsx)
  'revision.todayTime': 'Today {time}',
  'revision.loadFailed': 'Failed to load revision history',
  'revision.rollbackFailed': 'Failed to restore revision',
  'revision.buttonTitle': 'View saved snapshots of this card and restore with one click',
  'revision.restored': 'Restored',
  'revision.button': 'History',
  'revision.dialogLabel': 'Card Revision History',
  'revision.dialogTitle': 'Revision Snapshots',
  'revision.close': 'Close revision history',
  'revision.loading': 'Loading revisions…',
  'revision.empty':
    'No revision snapshots yet. Snapshots are saved automatically before AI edits so you can restore anytime.',
  'revision.latest': 'Latest',
  'revision.autoBackup': 'Auto-backup',
  'revision.restoreTitle': 'Restore card to this snapshot',
  'revision.restoring': 'Restoring',
  'revision.restore': 'Restore',

  // Knowledge surface (KnowledgeSurface.tsx)
  'knowledge.fsrs.1': 'Again',
  'knowledge.fsrs.2': 'Hard',
  'knowledge.fsrs.3': 'Good',
  'knowledge.fsrs.4': 'Easy',
  'knowledge.nextReviewDays': 'Next review in ~{days}d',
  'knowledge.reviewRecorded': 'Review recorded',
  'knowledge.defaultTag': 'Core',
  'knowledge.reviewedCount': 'Reviewed {count}×',
  'knowledge.newCard': 'New card',
  'knowledge.pinSelectedTitle': 'Pin selected text as a desktop sticky note',
  'knowledge.pinSummaryTitle': 'Pin card summary as a desktop sticky note',
  'knowledge.pinned': 'Pinned',
  'knowledge.pinSticky': 'Pin Sticky',
  'knowledge.fsrsTooltip':
    'FSRS spaced repetition schedules your next review based on recall strength',
  'knowledge.fsrsLabel': 'Spaced Review (FSRS):',
  'knowledge.dropTitle': 'Drop to open this card',
  'knowledge.dropHint': 'Release on the study canvas to start reading',
  'knowledge.headerSplitterAria':
    'Drag up or down to resize header; double-click to collapse or expand',
  'knowledge.headerSplitterTitle':
    'Drag up/down to resize header · Double-click to collapse/expand',
  'knowledge.headerCollapse': 'Collapse',
  'knowledge.headerExpand': 'Expand',
  'knowledge.headerCollapseTitle':
    'Collapse header to reclaim reading & interactive space',
  'knowledge.headerExpandTitle':
    'Expand full card header (summary & spaced review)',

  // Markdown surface (MarkdownCardSurface.tsx)
  'markdown.pen.yellow': 'Yellow',
  'markdown.pen.mint': 'Mint',
  'markdown.pen.coral': 'Coral',
  'markdown.pen.sky': 'Sky',
  'markdown.selectedText': 'Selected: "{text}"',
  'markdown.selectHint': 'Select any sentence below → click a highlighter to save',
  'markdown.highlightTitle': 'Highlight selection in {color}',
  'markdown.selectFirstTitle': 'Select text in the note first',
  'markdown.savedHighlights': 'Highlights ({count}):',
  'markdown.removeHighlight': 'Remove highlight',
  'markdown.emptyContent':
    '*No content yet. Pick a card on the right or create a new card.*',

  // Interactive HTML card (InteractiveHtmlSandbox.tsx)
  'sandbox.boolYes': 'Yes',
  'sandbox.boolNo': 'No',
  'sandbox.pass1Count': 'Pass 1: {count}',
  'sandbox.masteredCount': 'Mastered {count}',
  'sandbox.notesCount': 'Notes {count}',
  'sandbox.checkedCount': 'Checked {count}',
  'sandbox.askStatePrompt':
    'Based on my latest live state and progress in "{title}", analyze what I have mastered, highlight weak spots, and suggest my next practice steps.',
  'sandbox.improveDraft': 'Please update the current interactive card: ',
  'sandbox.storageTooltip': 'Auto-saved {count} local entries and synced with Agent',
  'sandbox.storageSaved': 'Progress auto-saved',
  'sandbox.liveSynced': 'Live state synced',
  'sandbox.interactiveCard': 'Interactive Card',
  'sandbox.askStateTitle': 'Ask AI to explain based on your live interactive state',
  'sandbox.askState': 'Ask About State',
  'sandbox.improveTitle':
    'Prefill the Agent composer so you can describe what to improve',
  'sandbox.improve': 'Improve with AI',
  'sandbox.reloadTitle': 'Reload interactive card (preserves saved progress)',
  'sandbox.reload': 'Reload',
  'sandbox.exitFullscreenTitle': 'Exit fullscreen mode (Esc)',
  'sandbox.enterFullscreenTitle': 'Expand interactive card to fullscreen',
  'sandbox.exitFullscreen': 'Exit Fullscreen',
  'sandbox.enterFullscreen': 'Fullscreen',
  'sandbox.runningFullscreen': 'Running "{title}" in Fullscreen Focus mode',
  'sandbox.returnWorkbench': 'Return to Workbench',
  'sandbox.telemetryToggleTitle': 'Show or hide live widget state details',
  'sandbox.runtimeErrorFix': '{count} script error(s) · Fix with AI',
  'sandbox.runtimeErrorPrompt':
    'The interactive card "{title}" hit the following runtime script error(s). Please inspect the relevant code with read_card and fix it cleanly with patch_card_html:\n{errors}',

  // Study workbench shell (StudyWorkbench.tsx)
  'workbench.replying': 'Replying',
  'workbench.promptSameCard':
    'Please extract the 3 core takeaways and most common pitfalls of "{title}".',
  'workbench.promptCompareCards':
    'Compare "{targetTitle}" with the current study card "{activeTitle}": what are their core connections, key differences, and how do they work together in practice?',
  'workbench.noPluginTitle': 'No knowledge plugin selected',
  'workbench.noPluginDesc':
    'Return to the desktop to pick a subject plugin, or let AI generate a new one.',
  'workbench.backDesktop': 'Back to Desktop',
  'workbench.readoutCollapsed':
    'Study {knowledge}% · Agent {agent}% (Card Wall collapsed)',
  'workbench.readoutFull': 'Study {knowledge}% · Agent {agent}% · Cards {bento}%',
  'workbench.spineAria':
    'Drag to resize Study and Agent panes; double-click to reset',
  'workbench.spineTitle': 'Drag to resize Study & Agent · Double-click to reset',
  'workbench.emptyCardsTitle': 'No knowledge cards in this plugin yet',
  'workbench.emptyCardsDesc':
    'Click "Add Cards" on the right to import references or create your first card.',
  'workbench.gutterAria':
    'Drag to resize Agent and Card Wall; double-click to reset',
  'workbench.gutterTitle': 'Drag to resize Agent & Card Wall · Double-click to reset',
  'workbench.collapseWallTitle': 'Collapse card wall for focused two-pane study',
  'workbench.collapseWallAria': 'Collapse card wall',
  'workbench.expandWallTitle': 'Expand card wall',
  'workbench.expandWallLabel': 'Cards',
  'workbench.defaultCardTag': 'Card',
  'workbench.dragHint': 'Press R to cycle size · Drop to swap / read / compare',
  'workbench.backDesktopAria': 'Back to desktop',
  'workbench.mobileWall': 'Cards',
  'workbench.mobileStudy': 'Study',
  'workbench.mobileStudyShort': 'Study',
  'workbench.mobileAgent': 'AI Tutor',
  'workbench.mobileEmptyStudy': 'No active study card',
  'workbench.mobileGoWall': 'Go to Cards',
  'workbench.mobileComparing': 'Comparing with "{title}"',
  'workbench.mobileOpenTutorHint': 'Tap to open AI Tutor · Explain / Socratic / Quiz',
  'workbench.mobileExpand': 'Open',
  'workbench.mobileClose': 'Close',

  // Agent pane (AgentPane.tsx)
  'agent.effort.low.label': 'Low',
  'agent.effort.low.hint': 'Low effort: faster, concise responses',
  'agent.effort.medium.label': 'Med',
  'agent.effort.medium.hint': 'Medium effort: balanced speed and depth (default)',
  'agent.effort.high.label': 'High',
  'agent.effort.high.hint':
    'High effort: thorough reasoning, edge cases, and step-by-step analysis',
  'agent.effortPill': 'Effort: {label}',
  'agent.effortTooltip': '{hint} (click to cycle Low / Med / High)',
  'agent.mode.explain.label': 'Explain',
  'agent.mode.explain.hint': 'Clear, direct concept breakdown',
  'agent.mode.socratic.label': 'Socratic',
  'agent.mode.socratic.hint': 'Guided questioning to deepen understanding',
  'agent.mode.quiz.label': 'Quiz',
  'agent.mode.quiz.hint': 'Generate quick diagnostic questions',
  'agent.skillCat.create': 'Create',
  'agent.skillCat.drill': 'Drill',
  'agent.skillCat.analyze': 'Analyze',
  'agent.skillCat.session': 'Session',
  'agent.tool.search_library': 'Library Search',
  'agent.tool.propose_custom_tool': 'Propose Custom Tool',
  'agent.tool.inspect_reference_file': 'Inspect Reference',
  'agent.tool.list_reference_files': 'List References',
  'agent.tool.create_card': 'Create Card',
  'agent.tool.update_card': 'Update Card',
  'agent.tool.patch_card_html': 'Patch Interactive Card',
  'agent.tool.control_workspace_ui': 'Control Workspace UI',
  'agent.tool.update_ui_preferences': 'Update Appearance',
  'agent.tool.inspect_app_diagnostics': 'Inspect Diagnostics',
  'agent.tool.create_plan_item': 'Add Study Plan',
  'agent.tool.pin_sticky_note': 'Pin Sticky Note',
  'agent.tool.read_card': 'Read Card',
  'agent.tool.list_plugin_cards': 'List Cards',
  'agent.tool.append_video_note': 'Append Video Note',
  'agent.tool.vision_bridge': 'Vision Analysis',
  'agent.tool.save_reference_note': 'Save Reference Note',
  'agent.msg.editResend': 'Edit',
  'agent.msg.editResendTitle': 'Rewind before this turn and edit the message',
  'agent.msg.rewindHere': 'Rewind',
  'agent.msg.rewindHereTitle': 'Keep up to this turn and discard later messages',
  'agent.msg.copy': 'Copy',
  'agent.msg.copied': 'Copied',
  'agent.msg.saveAsCard': 'Save Card',
  'agent.msg.savedAsCard': 'Card Saved',
  'agent.msg.saveAsCardTitle': 'Save this reply as a new Markdown study card',
  'agent.msg.saveCardTag': 'AI Note',
  'agent.msg.saveCardTitlePrefix': '{card} · Note',
  'agent.msg.pinSticky': 'Sticky',
  'agent.msg.pinnedSticky': 'Pinned',
  'agent.msg.pinStickyTitle': 'Pin this reply as a desktop sticky note',
  'agent.msg.regenerate': 'Regenerate',
  'agent.msg.regenerateTitle': 'Discard this reply and re-run the preceding prompt',
  'agent.queueBtn': 'Queue',
  'agent.queueBtnTitle':
    'Queue message to send automatically after this reply finishes (Ctrl+Enter)',
  'agent.queuedBanner': 'Queued — sends after reply: ',
  'agent.queuedClearAria': 'Remove queued message',
  'agent.dockHintStreamingQueue': 'Esc stop · Enter steer · Ctrl+Enter queue',
  'agent.compactingNotice': 'Compacting conversation context…',
  'agent.compactedNotice':
    'Context compacted: {before} → {after} tok ({count} earlier turns summarized)',
  'agent.compactNothingNotice': 'Too few messages to compact yet',
  'agent.compactFailedNotice': 'Failed to compact context',
  'agent.abortedRestoredNotice':
    'Stopped — your message is back in the input box for editing',
  'agent.modelUnconfigured': 'Model not configured',
  'agent.defaultCardTag': 'Card',
  'agent.refLinked': 'Local link',
  'agent.refUploaded': 'Uploaded',
  'agent.untitledSticky': 'Untitled Sticky',
  'agent.skillFallbackMsg':
    '{command} {name}: Run this learning skill on the current study card.',
  'agent.quickPromptCompare1':
    'Compare the key differences between "{active}" and "{compare}"',
  'agent.quickPromptCompare2': 'How do these two concepts work together in practice?',
  'agent.quickPrompt1':
    'Explain the core idea of this card with a plain, intuitive example',
  'agent.quickPrompt2': 'Give me 2 tricky diagnostic questions to test my understanding',
  'agent.proposalApprovedFallback':
    'Tool approved and saved to your local tool library.',
  'agent.proposalRejectedFallback':
    'Custom tool proposal rejected. Nothing was executed or saved.',
  'agent.xrayTitle': 'Open X-Ray to inspect full tool arguments and context budget',
  'agent.toolsRunning': 'Running Agent tools ({count})',
  'agent.toolsUsed': 'Used {count} tool(s) this turn',
  'agent.openXray': 'Open X-Ray',
  'agent.telemetryTitle': 'AI is synced with the live state of the interactive card',
  'agent.telemetryBadge': 'Live Linked',
  'agent.clearChatTitle': 'Clear chat for this card (/clear)',
  'agent.clearChatAria': 'Clear chat for this card',
  'agent.strictGroundingTitle':
    'Strict grounding: answer only from enabled reference sources with [n: source · location] citations',
  'agent.strictGrounding': 'Sources Only',
  'agent.sourcesActiveCount': 'Sources {enabled}/{total} active',
  'agent.importSourcesHint': 'Import sources on the right',
  'agent.welcomeTitle': "Hi! I'm your {persona}",
  'agent.welcomePrefix': 'Currently studying ',
  'agent.welcomeCardWrap': '"{title}"',
  'agent.welcomeMid1': '. Type ',
  'agent.welcomeMid2': ' for learning skills (like ',
  'agent.welcomeMid3': ', ',
  'agent.welcomeMid4': '), or ',
  'agent.welcomeSuffix': ' to reference cards, books, or stickies.',
  'agent.comparingCard': 'Comparing "{title}"',
  'agent.proposalBadge': 'Approval Required · Custom Python Tool',
  'agent.proposalUpdateBadge': 'Update Tool',
  'agent.proposalChangeSummary': 'Changes:',
  'agent.proposalApproveUpdate': 'Approve Update & Run',
  'agent.proposalPaths': 'Declared Paths:',
  'agent.proposalWarnings': 'Safety Warnings:',
  'agent.proposalStaticOk':
    'Static check passed · Isolated secret-free subprocess (15s timeout)',
  'agent.proposalHideCode': 'Hide Python source',
  'agent.proposalShowCode': 'View full Python source',
  'agent.proposalReject': 'Reject',
  'agent.proposalRunning': 'Running…',
  'agent.proposalApprove': 'Approve & Save Tool',
  'agent.proposalApprovedPrefix': '✓ Approved: ',
  'agent.proposalRejectedPrefix': 'Rejected: ',
  'agent.proposalDismissAria': 'Dismiss result',
  'agent.thinking': 'Thinking…',
  'agent.thinkingElapsed': 'Thinking · {sec}s',
  'agent.thinkingLiveTitle': 'Thinking · {sec}s',
  'agent.thinkingDone': 'Thought process',
  'agent.thinkingExpandAria': 'Expand thought process',
  'agent.thinkingCollapseAria': 'Collapse thought process',
  'agent.replyingElapsed': 'Replying · {sec}s',
  'agent.slashHeader':
    'Learning Skills (↑↓ navigate · Enter/Tab select · Esc close)',
  'agent.closeSlashAria': 'Close skills menu',
  'agent.slashEmpty': 'No matching learning skills',
  'agent.mentionHeader': 'Reference Context (Cards / Sources / Stickies)',
  'agent.closeMentionAria': 'Close context menu',
  'agent.mentionEmpty': 'No matching context items',
  'agent.sectionCards': 'Plugin Cards',
  'agent.sectionRefs': 'References',
  'agent.sectionStickies': 'Sticky Notes',
  'agent.removeSkillAria': 'Remove skill',
  'agent.chipCard': '@Card: {title}',
  'agent.removeCompareAria': 'Remove compared card',
  'agent.chipRef': '@Source: {name}',
  'agent.removeRefAria': 'Remove referenced source',
  'agent.chipSticky': '@Sticky: {title}',
  'agent.removeStickyAria': 'Remove referenced sticky',
  'agent.dockHintStreaming': 'Esc stop · Enter steer',
  'agent.dockHintIdle': 'Enter send · Shift+Enter newline',
  'agent.placeholderStreaming': 'Type to interrupt & steer mid-reply, press Enter…',
  'agent.placeholderSkill': 'Add notes for "{name}", or press Enter to run…',
  'agent.placeholderDefault':
    'Ask anything · / skills · @ cards, sources, stickies…',
  'agent.skillsBtnTitle': 'Open learning skills menu (/)',
  'agent.skillsBtn': 'Skills',
  'agent.mentionBtnTitle': 'Reference cards, sources, or stickies (@)',
  'agent.mentionBtn': 'Context',
  'agent.stopTitle': 'Stop generating immediately (Esc)',
  'agent.stopBtn': 'Stop (Esc)',
  'agent.steerTitle': 'Interrupt and steer with your new message (Enter)',
  'agent.steerBtn': 'Steer',
  'agent.sendAria': 'Send to Agent',
  'agent.sendBtn': 'Send',
  'agent.dropTitle': 'Drop onto Agent',
  'agent.dropDesc': 'Compare with the active card immediately',

  // Video companion (VideoCompanionSurface.tsx)
  'video.sampleSrt': `00:00:12,000 --> 00:00:45,000
First, we explain why longer context is not always better: KV-cache memory and attention dilution are the core bottlenecks.

00:01:30,000 --> 00:02:18,000
Look closely at the three-part Context Budget on the board: a static prefix keeps Prompt Cache hits high, the middle holds the active study card, and the tail handles automatic compaction.

00:03:05,000 --> 00:03:55,000
The final piece is the Permission Gate: before an Agent modifies your workspace or executes external code, require reviewable approval and snapshot rollback.`,
  'video.audioReadError': 'Failed to read audio slice',
  'video.demoHeading': 'Sample Course Timeline Frame',
  'video.demoBody':
    'Load a local video or capture a course window to snapshot real frames. This is a timeline preview frame.',
  'video.autoCapturedFeedback':
    'Slide change settled — captured @ {time} and sent to Agent',
  'video.autoCapturedPrompt':
    'Detected a slide or whiteboard change at {time}. Summarize the key takeaways from this frame and call append_video_note at {sec}s to add a concise timestamped focus note.',
  'video.noAudioTrack':
    'This capture stream has no audio track for live transcription.',
  'video.noRecorderSupport':
    'Audio recording slices are not supported in this environment.',
  'video.transcribeFailedCheck':
    'Audio transcription failed. Check Whisper settings.',
  'video.transcribedFeedback': 'Transcribed @ {time}: {text}…',
  'video.transcribeFailedReason': 'Transcription failed: {error}',
  'video.transcribeFailed': 'Audio transcription failed',
  'video.noSourcesFound':
    'No capturable windows or screens detected. Please check screen capture permissions.',
  'video.browserCaptureLabel': 'Browser Window / Screen',
  'video.noDisplayMedia': 'Window/screen capture is not supported in this browser.',
  'video.captureEnded': 'Window capture ended',
  'video.captureStartedWithAudio':
    'Capturing "{label}" (video + audio; auto-notes & live transcript available)',
  'video.captureStartedVideoOnly':
    'Capturing "{label}" (video only; auto-notes on slide change available)',
  'video.captureFailedReason': 'Capture failed: {error}',
  'video.captureCancelled': 'Window capture cancelled',
  'video.loadedLocalVideo': 'Loaded local video "{name}" (zero upload)',
  'video.framePromptSection': ' (current section: {title})',
  'video.framePrompt':
    'Analyze the board, diagram, or key concept shown at {time}{section}. Explain the key takeaway and any common pitfalls clearly.',
  'video.sentDemoFrame':
    'Sent timeline preview frame @ {time} (load a local video or capture a window for live frames)',
  'video.sentLiveFrame': 'Captured live frame @ {time} and sent to Agent',
  'video.sentTimestampOnly': 'Asked Agent with timestamp @ {time}',
  'video.chunkedNotesDone': 'Generated seekable timestamped focus notes',
  'video.chunkedLiveTranscriptDone':
    'Organized live audio transcript into timestamped focus notes',
  'video.askNotePrompt':
    'Please walk through the section at {time} "{title}" in detail: {summary}',
  'video.modeLocal': 'Local Video',
  'video.modeCapture': 'Capture Window / Screen',
  'video.changeLocalVideo': 'Change Video',
  'video.openLocalVideo': 'Open Local Video',
  'video.switchWindow': 'Switch Window',
  'video.chooseWindow': 'Choose Window',
  'video.stopCapture': 'Stop Capture',
  'video.chunkTranscriptBtn': 'Chunk Transcript / SRT',
  'video.pickerTitle':
    'Select a course window or screen to watch alongside AI notes',
  'video.refresh': 'Refresh',
  'video.close': 'Close',
  'video.loadingThumbnails': 'Loading open window thumbnails…',
  'video.noOpenWindows':
    'No open windows found. Open your video player and click Refresh.',
  'video.sourceScreen': 'Screen',
  'video.sourceWindow': 'Window',
  'video.transcriptDrawerHint':
    'Paste .srt subtitles or a course transcript to generate seekable timestamped notes:',
  'video.insertSampleSrt': 'Insert Sample SRT',
  'video.transcriptPlaceholder':
    'Supports SRT timestamps or plain transcripts, e.g.:\n00:01:20 Explaining the Attention scaling factor...',
  'video.cancel': 'Cancel',
  'video.chunking': 'Generating notes…',
  'video.generateTimeline': 'Generate Timeline Notes',
  'video.capturingFallback': 'Capturing',
  'video.captureEmptyTitle':
    'Capture Course Window / Screen (works without subtitles)',
  'video.captureEmptyDesc':
    'Capture any browser lecture or video player window, auto-detect slide/board transitions to log key notes, and optionally enable live audio transcription.',
  'video.chooseWindowStart': 'Choose Window to Start',
  'video.demoModeBadge': 'Sample Timeline Preview',
  'video.activeSectionLabel': 'Active section · {time}',
  'video.noVideoLoaded': 'No local video loaded yet',
  'video.openVideoTitleHint': 'Click "Open Local Video" above for instant playback',
  'video.openVideoDescHint':
    'Play local MP4/WebM files directly with zero upload wait, or switch to "Capture Window / Screen" for online lectures.',
  'video.scrubberAria': 'Preview timeline scrubber',
  'video.scrubberHint':
    'Drag scrubber or click any timestamp note on the right',
  'video.loadRealVideo': 'Load Local Video',
  'video.autoNoteToggle': 'Auto-Note on Slide Change',
  'video.liveAudioNoTrack': 'No audio track in this capture stream',
  'video.liveAudioWhisperTitle': 'Transcribe spoken audio every 45s via Whisper',
  'video.liveAudioConfigureTitle':
    'Configure Whisper audio transcription in Settings first',
  'video.liveAudioToggle': 'Live Audio Transcript',
  'video.watchingCount': 'Watching · {count} captured',
  'video.liveTranscriptCount': 'Live Transcript ({count} segments)',
  'video.organizing': 'Organizing…',
  'video.summarizeToNotes': 'Summarize to Notes',
  'video.frameAnalysisTitle': 'Single-Frame Analysis',
  'video.nativeVisionTitle': 'Your primary model natively supports vision input',
  'video.nativeVisionBadge': 'Native Vision Ready',
  'video.visionSlotTitle':
    'Dedicated vision model slot is enabled for captured frames',
  'video.visionSlotBadge': 'Vision Slot Ready',
  'video.timestampOnlyTitle':
    'Enable native vision or configure a vision model in Settings',
  'video.timestampOnlyBadge': 'Timestamp Context',
  'video.frameQuestionPlaceholder':
    'Optional question: what does this formula or diagram mean?',
  'video.captureAndAsk': 'Capture & Ask',
  'video.capturedFrameAlt': 'Captured video frame {time}',
  'video.notesHeader': 'Timestamped Focus Notes',
  'video.notesCount': '{count} notes',
  'video.notesEmpty':
    'No timestamped notes yet. Enable "Auto-Note on Slide Change" or click "Chunk Transcript / SRT" above.',
  'video.askNoteTitle': 'Ask Agent to explain this section',
  'video.askNoteBtn': 'Ask',
  'video.pinNoteTitle': 'Pin as desktop sticky note',
  'video.pinnedBtn': 'Pinned',
  'video.pinBtn': 'Pin',
  'video.companionNotes': 'Course Companion Notes',

  // Bento card wall (BentoCardWall.tsx)
  'wall.media.image': '[Image]',
  'wall.media.audio': '[Audio]',
  'wall.media.video': '[Video]',
  'wall.web.webpage': '[Web]',
  'wall.htmlDefaultTitle': 'Interactive HTML Card',
  'wall.htmlDefaultSummary':
    'Interactive HTML card imported from {filename} (progress auto-saved)',
  'wall.htmlStarter': `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8" />
<style>
  body { font-family: system-ui, sans-serif; background: #FAF6EC; color: #1E1D1B; margin: 0; padding: 14px; }
  .panel { border: 2px solid #1E1D1B; border-radius: 12px; padding: 14px; background: #FFFDF8; box-shadow: 3px 3px 0 #1E1D1B; }
  h3 { margin: 0 0 8px; font-weight: 900; }
  input[type=range] { width: 100%; margin: 10px 0; }
  .pill { display: inline-block; padding: 4px 10px; border: 2px solid #1E1D1B; border-radius: 999px; background: #D4F3E4; font-weight: 800; font-size: 13px; }
</style>
</head>
<body>
  <div class="panel">
    <h3>Interactive Lab Slider</h3>
    <input id="slider" type="range" min="1" max="100" value="42" />
    <div>Current value: <span id="val" class="pill">42</span></div>
  </div>
  <script>
    var s = document.getElementById('slider');
    var v = document.getElementById('val');
    function sync() {
      v.textContent = s.value;
      window.LearningBridge && window.LearningBridge.reportState({ value: Number(s.value), status: Number(s.value) > 70 ? 'high' : 'normal' });
    }
    s.addEventListener('input', sync);
    sync();
  </script>
</body>
</html>`,
  'wall.accent.cream': 'Cream',
  'wall.accent.sky': 'Sky',
  'wall.accent.mint': 'Mint',
  'wall.accent.lilac': 'Lilac',
  'wall.accent.coral': 'Coral',
  'wall.accent.paper': 'Paper',
  'wall.span.square': '1×1 Standard',
  'wall.span.wide': '2×1 Wide',
  'wall.span.tall': '1×2 Tall',
  'wall.span.feature': '2×2 Large',
  'wall.tile.unpinTitle': 'Unpin card (unlock)',
  'wall.tile.pinTitle': 'Pin card in place (locked on auto-pack & delete)',
  'wall.tile.unpinAria': 'Unpin card',
  'wall.tile.pinAria': 'Pin card',
  'wall.tile.cycleSpanMobileTitle': 'Cycle card size ({size})',
  'wall.tile.cycleSpanTitle': 'Cycle card size ({size}: 1×1 / 2×1 / 1×2 / 2×2)',
  'wall.tile.pinnedDeleteTitle': 'Pinned card — unpin before deleting',
  'wall.tile.lockedAria': 'Locked',
  'wall.tile.confirmDeleteTitle': 'Click again to delete this card',
  'wall.tile.deleteTitle': 'Delete card',
  'wall.tile.confirmDeleteAria': 'Confirm delete card',
  'wall.tile.confirmDeleteLabel': 'Delete?',
  'wall.tile.pinned': 'Pinned',
  'wall.tile.rotateTitle': 'Cycle size (or press R while dragging)',
  'wall.tile.rotateAria': 'Cycle card size',
  'wall.tile.accentTitle': 'Cycle card color',
  'wall.tile.defaultTag': 'Note',
  'wall.tile.dueTooltip': 'Due for spaced review (FSRS)',
  'wall.tile.active': 'Active',
  'wall.tile.comparing': 'Comparing',
  'wall.tile.compareTitle': 'Compare with active card in Agent',
  'wall.tile.dropSwap': 'Drop to swap',
  'wall.tile.pinnedLocked': 'Pinned · Locked',
  'wall.packToast': 'Grid packed',
  'wall.linkedOne': 'Linked locally (zero-copy): "{label}"',
  'wall.linkedMany': 'Linked {count} local items (zero-copy)',
  'wall.linkFailedFallback': 'Failed to link local path. Check that the path exists.',
  'wall.linkFailed': 'Link failed: {error}',
  'wall.interactiveTag': 'Interactive',
  'wall.htmlImported':
    'Imported interactive HTML card "{title}" (progress auto-saved)',
  'wall.htmlImportFailedReason': 'HTML import failed: {error}',
  'wall.htmlImportFailed': 'Failed to import HTML interactive card',
  'wall.unlinked': 'Unlinked "{label}" (original files on disk untouched)',
  'wall.unlinkFailedReason': 'Unlink failed: {error}',
  'wall.unlinkFailed': 'Unlink failed',
  'wall.uploadedOne': 'Uploaded "{name}"',
  'wall.uploadedMany': 'Uploaded {count} reference files',
  'wall.uploadFailedFallback': 'Failed to upload reference files',
  'wall.uploadFailed': 'Upload failed: {error}',
  'wall.urlSaved': 'Saved offline snapshot "{name}"',
  'wall.urlFailedFallback':
    'URL import failed. Check that the address is reachable.',
  'wall.urlFailed': 'Import failed: {error}',
  'wall.toggleFailedReason': 'Toggle failed: {error}',
  'wall.toggleFailed': 'Failed to toggle source',
  'wall.sourceCount': '{count} sources',
  'wall.allSources': 'all sources',
  'wall.chunkCount': ' · {count} chunks',
  'wall.reindexed': 'Library reindexed ({sources}{chunks})',
  'wall.reindexFailedReason': 'Reindex failed: {error}',
  'wall.reindexFailed': 'Reindex failed',
  'wall.extractNeedRefs':
    'Link local files/folders or upload reference materials before extracting cards with AI.',
  'wall.extractPlanSuffix': ' + {count} plan(s)',
  'wall.extractOfflineSuffix': ' (offline summary)',
  'wall.extractedSuccess': 'Extracted {cards} study card(s){plans}{offline}',
  'wall.extractFailed': 'Card extraction failed. Please try again.',
  'wall.digestQuote': '"{name}"',
  'wall.digestSep': ', ',
  'wall.digestMore': ' ({count} sources total)',
  'wall.digestPrompt':
    'I have prepared reference materials for this plugin: {names}{more}. Please call list_reference_files, inspect large books/docs via inspect_reference_file(mode="toc") first, then search/chunk key sections as needed to: 1) create 2-3 high-signal Markdown study cards with ==highlighted== key takeaways; 2) add follow-up review tasks to my daily study plan.',
  'wall.newCardTag': 'New Card',
  'wall.defaultCardSummary': 'Core study notes for {title}',
  'wall.defaultMdContent':
    '## {title}\n\nWrite your key insights and breakdowns here…',
  'wall.cardsCount': '{count} cards',
  'wall.hintMobile': 'Tap to read · Tap card size to adjust layout',
  'wall.hintDesktop':
    'Drag to reorder / read / compare · Press R while dragging to resize',
  'wall.autoPackTitle':
    'Auto-pack cards densely across 2×2 / 2×1 / 1×2 / 1×1 slots',
  'wall.packing': 'Packing…',
  'wall.autoPack': 'Auto-Pack',
  'wall.close': 'Close',
  'wall.addCards': 'Add Cards',
  'wall.pickFilesTitle':
    'Pick local PDF/EPUB/Word/Excel/HTML files with zero-copy linking',
  'wall.linking': 'Linking…',
  'wall.pickFiles': 'Link Files',
  'wall.pickFolderTitle':
    'Pick a local folder to link your entire study library (zero-copy)',
  'wall.pickFolder': 'Link Folder',
  'wall.linkPathTitle':
    'Link local PDF/EPUB books or directories by path with zero copying',
  'wall.linkPath': 'Link Local Path',
  'wall.uploadTitle':
    'Upload PDF / Word / Excel / EPUB / HTML / image / audio / video references',
  'wall.uploading': 'Uploading…',
  'wall.upload': 'Upload Files',
  'wall.importUrlTitle':
    'Fetch webpages, llms.txt docs, or GitHub repos as offline Markdown snapshots',
  'wall.importUrl': 'Import URL / GitHub',
  'wall.importHtmlTitle':
    'Import any self-contained .html/.htm page as an interactive card',
  'wall.importing': 'Importing…',
  'wall.importHtml': 'Import HTML Card',
  'wall.urlPopoverTitle': 'Save Webpage / llms.txt / GitHub Repo Offline',
  'wall.closeUrlPopoverAria': 'Close URL importer',
  'wall.urlKindAuto': 'Auto',
  'wall.urlKindWebpage': 'Webpage',
  'wall.urlPlaceholder': 'https://github.com/owner/repo or doc URL / llms.txt',
  'wall.fetching': 'Fetching…',
  'wall.fetchImport': 'Import',
  'wall.linkPopoverTitle': 'Zero-Copy Link Local Book or Folder',
  'wall.closeLinkPopoverAria': 'Close link panel',
  'wall.linkPlaceholder': 'e.g. D:\\Books or D:\\Books\\handbook.pdf',
  'wall.linkNow': 'Link Now',
  'wall.linkNotice':
    '[Local · Zero-Copy] Stores only the path without copying large files. Unlinking removes the index only and never deletes files on disk.',
  'wall.tabAiExtract': 'Extract Cards with AI',
  'wall.tabManual': 'Manual',
  'wall.extractStep1': '1. Select references ({selected}/{total})',
  'wall.addFilesShort': 'Add Files',
  'wall.addFolderShort': 'Add Folder',
  'wall.uploadShort': 'Upload',
  'wall.linkPathShort': 'Link Path',
  'wall.noRefsTitle': 'No reference materials in this plugin yet',
  'wall.noRefsDesktop':
    'Click "Add Files" or "Add Folder" above to zero-copy link books, PDFs, HTML, or notes.',
  'wall.noRefsBrowser':
    'Click "Upload" or "Link Path" above to add PDF/EPUB/Word/Excel/HTML sources.',
  'wall.refLinkedShort': 'Local link',
  'wall.extractStep2': '2. Focus topic or instructions (optional)',
  'wall.extractFocusPlaceholder':
    'e.g. Break chapter 1 hash maps & two pointers into 3 study cards',
  'wall.extractCountLabel': 'Cards:',
  'wall.extractCountOption': '{count}',
  'wall.clearAll': 'Clear All',
  'wall.selectAll': 'Select All',
  'wall.cancel': 'Cancel',
  'wall.extracting': 'Reading sources & extracting cards…',
  'wall.extractSubmit': 'Extract Study Cards',
  'wall.kindMarkdown': 'Markdown',
  'wall.kindHtml': 'Interactive HTML',
  'wall.kindVideo': 'Video Companion',
  'wall.importHtmlFileBtn': 'Import .html File',
  'wall.titlePlaceholder': 'Card title (required)',
  'wall.tagPlaceholder': 'Tag, e.g. Core Concept',
  'wall.summaryPlaceholder': 'One-line summary (shown on the card tile)',
  'wall.colorLabel': 'Color:',
  'wall.sizeAria': 'Card size',
  'wall.minUnit': 'min',
  'wall.htmlContentPlaceholder':
    'Self-contained HTML+CSS+JS (supports localStorage persistence and window.LearningBridge?.reportState({ ... }))',
  'wall.mdContentPlaceholder':
    'Write Markdown study notes (supports ==highlights==, tables, code blocks, checklists)…',
  'wall.saving': 'Saving…',
  'wall.createAndOpen': 'Create & Open',
  'wall.refLibTitle': 'Reference Library',
  'wall.refLibActive': '{enabled}/{total} active',
  'wall.reindexTitle':
    'Rebuild full-text search index across all sources (SQLite FTS5 / BM25)',
  'wall.indexing': 'Indexing…',
  'wall.reindex': 'Reindex',
  'wall.localZeroCopyBadge': '[Local · Zero-Copy]',
  'wall.revealTitle': 'Reveal file or folder in file explorer',
  'wall.revealAria': 'Reveal in explorer',
  'wall.unlinkTitle': 'Remove link only — never deletes files on disk',
  'wall.unlinking': 'Unlinking…',
  'wall.unlink': 'Unlink',
  'wall.localBadge': '[Local]',
  'wall.moreRefs': '+{count} more sources (all indexed for search)',
  'wall.extractBtn': 'Extract Cards with AI',
  'wall.askAgentRefsTitle':
    'Let the Agent read your sources via tools and break them down',
  'wall.readingRefs': 'Reading…',
  'wall.askAgent': 'Ask Agent',
  'wall.emptyCards': 'No knowledge cards yet',
  'wall.createFirstCard': '+ Create First Card',
  'wall.importToggle': 'Import',
  'wall.importToggleTitle': 'Show or hide local file, URL, and HTML card import actions',
  'wall.refExpand': 'Expand',
  'wall.refCollapse': 'Collapse',
  'wall.refQuickExtract': 'AI Extract',
  'wall.refQuickExtractTitle': 'Extract new study cards from references with AI',
  'wall.refFolderBadge': 'Folder',
  'wall.creatorModalTitle': 'Add Study Cards',
  'wall.closeCreatorModalAria': 'Close card creator dialog',
  'wall.tabVideoCompanion': 'Video Companion',
  'wall.videoStepLocalTitle': 'Option 1 · Local Video (Zero-Copy Stream)',
  'wall.videoNoRefsHint':
    'No video files (.mp4 / .webm / .mkv / .mov / .avi) mounted yet. Mount one above to stream directly.',
  'wall.videoTitleLabel': 'Card title (optional, defaults to filename)',
  'wall.videoTitlePlaceholder': 'e.g. Lecture 3 Backprop Derivation',
  'wall.videoCreateLocalBtn': 'Create Local Video Card',
  'wall.videoStepCaptureTitle': 'Option 2 · Live Course Window Capture',
  'wall.videoStepCaptureDesc':
    'Watch cloud players, Bilibili, or browser courses directly with live frame circling & auto notes.',
  'wall.videoCreateCaptureBtn': 'Create Live Window Companion',
  'wall.videoCaptureDefaultTitle': 'Live Lecture Companion',
  'wall.videoCaptureDefaultSummary':
    'Live lecture window capture with frame circling & timestamp notes',
  'wall.videoLocalDefaultSummary':
    'Zero-copy video companion bound to "{name}"',
  'wall.videoTag': 'Video',
  'wall.videoOpenCompanionBtn': 'Watch',
  'wall.videoOpenCompanionTitle':
    'Open or create a Video Companion card bound to this video',
  'wall.videoCardOpenedNotice': 'Opened video companion card "{title}"',
  'wall.videoCardCreatedNotice':
    'Created & opened video companion card for "{name}"',

  // Vector ink overlay (InkAnnotationOverlay.tsx)
  'ink.collapsedTitle':
    'Open ink dock (shortcut D) · Drag to snap to any edge',
  'ink.collapsedDrawingTitle':
    'Drawing active: click to open dock · Drag to snap · Esc for cursor',
  'ink.collapsedLabel': 'Ink',
  'ink.dragDockTitle': 'Drag to snap to left, right, top, or bottom edge',
  'ink.snapHintLeft': 'Snap to left edge',
  'ink.snapHintRight': 'Snap to right edge',
  'ink.snapHintTop': 'Snap to top edge',
  'ink.snapHintBottom': 'Snap to bottom edge',
  'ink.tool.cursor': 'Cursor / Select text (Esc)',
  'ink.tool.pencil': 'Pencil',
  'ink.tool.pen': 'Pen',
  'ink.tool.highlighter': 'Highlighter',
  'ink.tool.shapes': 'Shapes',
  'ink.tool.line': 'Line',
  'ink.tool.arrow': 'Arrow',
  'ink.tool.ellipse': 'Ellipse',
  'ink.tool.rect': 'Rectangle',
  'ink.tool.eraser': 'Eraser',
  'ink.colorWidthTitle': 'Color & stroke width',
  'ink.color.charcoal': 'Charcoal',
  'ink.color.crimson': 'Crimson',
  'ink.color.cobalt': 'Cobalt',
  'ink.color.forest': 'Forest',
  'ink.color.yellow': 'Yellow',
  'ink.width.thin': 'Thin',
  'ink.width.medium': 'Medium',
  'ink.width.bold': 'Bold',
  'ink.undo': 'Undo (Ctrl+Z)',
  'ink.redo': 'Redo (Ctrl+Shift+Z)',
  'ink.hideInk': 'Hide ink',
  'ink.showInk': 'Show ink',
  'ink.clear': 'Clear strokes',
  'ink.clearConfirm': 'Clear?',
  'ink.clearConfirmTitle': 'Click again to confirm clearing all strokes',
  'ink.collapse': 'Collapse',
  'ink.collapseTitle': 'Collapse dock (keep drawing with current tool; Esc for cursor)',
  'ink.aiAwareTitle':
    'AI automatically perceives {count} ink stroke(s) — just ask naturally',
  'ink.aiAwareShort': 'AI aware · {count}',

  // Upgraded Markdown floating highlights & margin notes
  'markdown.style.highlight': 'Highlight',
  'markdown.style.underline': 'Underline',
  'markdown.style.wavy': 'Wavy',
  'markdown.addNoteBtn': 'Note',
  'markdown.askAiBtn': 'Ask AI',
  'markdown.pinStickyBtn': 'Sticky',
  'markdown.pinnedStickyDone': 'Pinned',
  'markdown.notePlaceholder': 'Write your insight, question, or takeaway…',
  'markdown.noteSave': 'Save Note',
  'markdown.noteCancel': 'Cancel',
  'markdown.noteEditTitle': 'Edit highlight & note',
  'markdown.noteEmpty': 'No note yet — add one below…',
  'markdown.noteDelete': 'Delete',
  'markdown.askAiPrompt':
    'Please explain this highlighted passage from the current card: "{text}"',
  'markdown.askAiPromptWithNote':
    'Please explain this highlighted passage: "{text}" (My note: {note})',
  'markdown.fixedWidth': 'Fixed Width',
  'markdown.fixedWidthTitle':
    'Lock a 680px centered reading column to minimize text reflow while sketching',
  'markdown.highlightsPill': '{count} mark(s)',
  'markdown.highlightsPillTitle': 'Toggle saved highlights & notes list',
  'markdown.hasNoteTooltip': 'Note: {note}',

  // Interactive HTML ink toggle
  'sandbox.inkToggle': 'Ink',
  'sandbox.inkActive': 'Inking',
  'sandbox.inkToggleTitle':
    'Toggle freehand ink overlay over the interactive card (off by default; shortcut D)',

  // Video companion stream & frame circling
  'video.boundRefBadge': 'Linked Stream · {name}',
  'video.pauseAndCircleBtn': 'Pause & Circle Frame',
  'video.pauseAndCircleTitle':
    'Pause and freeze the current frame to draw circles/arrows before sending to AI',
  'video.frameEditorTitle': 'Annotate Video Frame @ {time}',
  'video.frameEditorHint':
    'Circle formulas or diagrams with pen/arrows, then send straight to the Agent',
  'video.frameSaveNoteToggle': 'Also save as timestamped focus note',
  'video.frameNoteTitlePlaceholder': 'Focus note title (optional)',
  'video.frameDefaultNoteTitle': 'Circled Frame @ {time}',
  'video.frameDefaultNoteSummary':
    'Captured and annotated frame at {time}. Click to jump back or ask AI.',
  'video.frameSendToAiBtn': 'Send Circled Frame to AI',
  'video.frameSending': 'Compositing…',
  'video.frameExitBtn': 'Exit',
  'video.frameSentAttached': 'Attached circled frame @ {time} to Agent composer',
  'video.frameSuggestedPrompt':
    'Please explain the circled region in this video frame at {time}, focusing on core concepts and common pitfalls.',
  'video.frameAttachmentLabel': 'Circled Frame @ {time}',
  'video.frameSnapshotFailed':
    'Could not snapshot frame yet — ensure the video has loaded',
  'video.quickCaptureNowBtn': 'Snap Now',
  'video.quickCaptureNowTitle':
    'Capture the current frame right now into timeline notes (bypasses cooldown)',
  'video.autoCapturedInitialFeedback':
    'Auto-capture on — captured initial frame @ {time}',
  'video.quickCapturedFeedback':
    'Captured frame @ {time} into timeline notes',
  'video.autoFrameNoteTitle': 'Auto Frame @ {time}',
  'video.manualFrameNoteTitle': 'Captured Frame @ {time}',
  'video.autoFrameNoteSummary':
    'Auto-captured on scene change @ {time}. Click thumbnail to circle & ask AI.',
  'video.manualFrameNoteSummary':
    'Captured frame @ {time}. Click thumbnail to circle or ask AI.',
  'video.thumbCircleHint': 'Circle',
  'video.thumbOpenEditorTitle':
    'Click to open frame annotator and ask AI',
  'video.deleteNoteTitle': 'Delete this captured frame / note',
  'video.deleteNoteAria': 'Delete captured frame',
  'video.deletedFrameFeedback': 'Deleted captured frame',
  'video.dismissLastCaptureTitle': 'Clear recent capture preview',
  'video.dismissLastCaptureAria': 'Clear preview',

  // Agent pane tool label & attachment preview
  'agent.tool.read_card_annotations': 'Read Card Annotations',
  'agent.tool.add_card_highlight': 'Highlight Card Text',
  'agent.tool.save_learning_skill': 'Save Learning Skill',
  'agent.tool.delete_learning_skill': 'Delete Learning Skill',
  'agent.tool.update_plugin': 'Update Library Settings',
  'agent.tool.import_web_url': 'Import Web Source',
  'agent.tool.update_custom_tool': 'Propose Tool Update',
  'agent.tool.dispatch_widget_command': 'Control Interactive Card',
  'agent.tool.read_memory': 'Read Learner Memory',
  'agent.tool.update_memory': 'Update Learner Memory',
  'agent.tool.ask_user_choices': 'Ask Clarifying Choices',
  'agent.tool.start_batch_card_extract': 'Batch Extract Cards',
  'agent.choice.answered': 'Answered',
  'agent.attachmentLabel': 'Annotated snapshot attached',
  'agent.attachmentRemoveAria': 'Remove attached image',
  'agent.attachmentDefaultPrompt':
    'Please explain the circled area in this attached image.',
  'agent.attachmentTimestamp': 'Video @ {time}',
  'agent.session.newBtn': 'New',
  'agent.session.newTitle': 'Archive current chat and start a fresh session (/clear)',
  'agent.session.historyBtn': 'History',
  'agent.session.historyTitle': 'Browse & resume previous chat sessions (/resume)',
  'agent.session.popoverTitle': 'Chat History (/resume)',
  'agent.session.closeAria': 'Close chat history',
  'agent.session.empty':
    'No saved sessions yet. Conversations are archived automatically when you start a new one.',
  'agent.session.activeBadge': 'Active',
  'agent.session.msgCount': '{count} msgs',
  'agent.session.untitled': 'Untitled Chat',
  'agent.session.resumeTitle': 'Resume this session',
  'agent.session.deleteAria': 'Delete session',
  'agent.session.archivedNotice':
    'Previous chat archived — restore anytime via History or /resume',
  'agent.session.startedNewNotice': 'Started a fresh chat session',
  'agent.session.resumedNotice': 'Resumed session: "{title}"',
  'agent.session.todayTime': 'Today {time}',
  'agent.scope.cardBtn': 'Card',
  'agent.scope.cardTitle':
    'Card mode: each card keeps its own independent chat history',
  'agent.scope.pluginBtn': 'Library',
  'agent.scope.pluginTitle':
    'Library mode: keep one continuous chat thread as you switch across cards',
  'agent.scope.cardHint': 'Scoped to this card',
  'agent.scope.pluginHint': 'Continuous across cards',
  'agent.scope.pluginGroupLabel': 'Cross-Card Library Thread',
  'agent.scope.jumpCardTitle':
    'Jump to "{title}" on the study canvas (stays in library chat)',
  'agent.scope.currentCardTitle': 'Asked on card: "{title}"',
  'agent.scope.welcomePluginBanner':
    'Library mode active: your conversation continues seamlessly across cards in "{plugin}".',
  'agent.session.tabCurrent': 'Current',
  'agent.session.tabLibrary': 'All by Card',
  'agent.session.libraryEmpty':
    'No saved chat sessions in this library yet. Conversations are grouped by card automatically.',
  'agent.session.libraryLoading': 'Loading library chat history…',
  'agent.session.quoteBtn': 'Quote',
  'agent.session.quoteTitle':
    'Insert a quoted reference to this session into the composer',
  'agent.session.quoteSnippet':
    '> [Quoted from "{label}" session "{title}"]\n> {preview}\n\n',
  'agent.session.quoteSnippetNoPreview':
    '> [Quoted from "{label}" session "{title}"]\n\n',
  'agent.session.jumpTitle': 'Switch to this card/thread and resume the session',

  // PDF reader surface (PdfReaderSurface.tsx) & PDF entries
  'pdf.loading': 'Loading local PDF…',
  'pdf.loadErrorTitle': 'Could not load this PDF',
  'pdf.missingSource':
    'No PDF reference is linked to this card. Click "Read" on any PDF in the Reference Library.',
  'pdf.retry': 'Retry',
  'pdf.prevPageTitle': 'Previous page',
  'pdf.nextPageTitle': 'Next page',
  'pdf.pageJumpAria': 'Jump to page',
  'pdf.pageLabel': 'Page {page}',
  'pdf.pageProgress': '{current} / {total}',
  'pdf.outlineBtn': 'Outline',
  'pdf.outlineTitle': 'Table of Contents',
  'pdf.outlineFilterPlaceholder': 'Filter headings…',
  'pdf.outlineNoMatch': 'No matching headings',
  'pdf.outlineMoreHint': '{count} more items — type above to filter',
  'pdf.zoomFit': 'Fit Width',
  'pdf.zoomFitTitle': 'Fit page to reading pane width',
  'pdf.zoomOutTitle': 'Zoom out',
  'pdf.zoomInTitle': 'Zoom in',
  'pdf.openSourceFile': 'Source',
  'pdf.openSourceFileTitle': 'Reveal original local PDF in file explorer',
  'pdf.renderingPage': 'Rendering page {page}…',
  'pdf.pageAnnotatedBadge': '{count}',
  'wall.pdfOpenReadBtn': 'Read',
  'wall.pdfOpenReadTitle': 'Open or create a PDF Reader card for this file',
  'wall.pdfCardOpenedNotice': 'Opened PDF Reader card "{title}"',
  'wall.pdfCardCreatedNotice': 'Created & opened PDF Reader card for "{name}"',
  'wall.kindPdf': 'PDF Reader',
  'wall.pdfPickLabel': 'Pick a mounted PDF document:',
  'wall.pdfNoRefsHint':
    'No .pdf files mounted yet. Link a local PDF book or paper on the right!',
  'wall.pdfDefaultSummary': 'Zero-copy paginated reading & circling for "{name}"',
  'wall.pdfTag': 'PDF',
};
