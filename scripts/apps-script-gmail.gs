/**
 * Triage Gmail Poller — Google Apps Script (5-minute time-driven trigger)
 *
 * Setup:
 * 1. Create a Gmail label named `Triage` and a processed sub-label `Triage/Imported`.
 * 2. Open https://script.google.com -> New project -> paste this file.
 * 3. In Project Settings -> Script Properties, add:
 *    - TRIAGE_WEBHOOK_URL: https://triage-crm.tanmayjain.workers.dev/api/webhooks/gmail
 *    - TRIAGE_GMAIL_SECRET: <256-bit random hex matching GMAIL_WEBHOOK_SECRET>
 * 4. Add a Time-driven trigger on `pollTriageLabel` every 5 minutes.
 *
 * Security:
 * - Zero Gmail OAuth token ever stored on Cloudflare Workers.
 * - Authenticates with 256-bit Authorization: Bearer header.
 * - Marks thread imported ONLY on HTTP 200.
 */

function pollTriageLabel() {
  var props = PropertiesService.getScriptProperties();
  var webhookUrl = props.getProperty('TRIAGE_WEBHOOK_URL');
  var secret = props.getProperty('TRIAGE_GMAIL_SECRET');

  if (!webhookUrl || !secret) {
    throw new Error('Missing TRIAGE_WEBHOOK_URL or TRIAGE_GMAIL_SECRET script property');
  }

  var triageLabel = GmailApp.getUserLabelByName('Triage');
  if (!triageLabel) return;

  var importedLabel =
    GmailApp.getUserLabelByName('Triage/Imported') ||
    GmailApp.createLabel('Triage/Imported');

  // Quoted sub-label path prevents re-polling imported threads every 5 minutes!
  var threads = GmailApp.search('label:Triage -label:"Triage/Imported"', 0, 15);
  for (var i = 0; i < threads.length; i++) {
    var thread = threads[i];
    var messages = thread.getMessages();
    var allSucceeded = true;

    for (var j = 0; j < messages.length; j++) {
      var msg = messages[j];
      var payload = {
        messageId: msg.getId(),
        threadId: thread.getId(),
        from: msg.getFrom(),
        subject: msg.getSubject(),
        receivedAt: msg.getDate().toISOString(),
        plainBody: (msg.getPlainBody() || '').slice(0, 40000),
        htmlBody: (msg.getBody() || '').slice(0, 40000),
        permalink: 'https://mail.google.com/mail/u/0/#inbox/' + thread.getId(),
      };

      var response = UrlFetchApp.fetch(webhookUrl, {
        method: 'post',
        contentType: 'application/json',
        headers: {
          Authorization: 'Bearer ' + secret,
        },
        payload: JSON.stringify(payload),
        muteHttpExceptions: true,
      });

      var code = response.getResponseCode();
      if (code !== 200) {
        allSucceeded = false;
        Logger.log('Triage webhook failed for message ' + msg.getId() + ': HTTP ' + code);
        break;
      }
    }

    if (allSucceeded) {
      thread.addLabel(importedLabel);
      thread.removeLabel(triageLabel);
    }
  }
}
