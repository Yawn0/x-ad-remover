const test = require('node:test');
const assert = require('node:assert/strict');
const pruner = require('../src/pruner.js');

test('isTargetApiUrl matches X/Twitter timeline and recommendation APIs only', () => {
  assert.equal(pruner.isTargetApiUrl('https://x.com/i/api/graphql/abc123/HomeTimeline'), true);
  assert.equal(pruner.isTargetApiUrl('https://x.com/i/api/graphql/xyz/TweetDetail'), true);
  assert.equal(pruner.isTargetApiUrl('https://twitter.com/i/api/2/guide.json'), true);
  assert.equal(pruner.isTargetApiUrl('https://x.com/i/api/1.1/users/recommendations.json'), true);
  assert.equal(pruner.isTargetApiUrl('https://x.com/i/api/1.1/trends/place.json'), true);

  assert.equal(pruner.isTargetApiUrl('https://x.com/home'), false);
  assert.equal(pruner.isTargetApiUrl('https://x.com/i/api/1.1/onboarding/task.json'), false);
  assert.equal(pruner.isTargetApiUrl('https://abs.twimg.com/responsive-web/client-web/main.js'), false);
});

test('prunes promoted tweets from HomeTimeline while preserving organic tweets and cursors', () => {
  const payload = {
    data: {
      home: {
        home_timeline_urt: {
          instructions: [
            {
              type: 'TimelineAddEntries',
              entries: [
                {
                  entryId: 'tweet-1001',
                  content: {
                    entryType: 'TimelineTimelineItem',
                    itemContent: {
                      itemType: 'TimelineTweet',
                      tweet_results: {
                        result: {
                          legacy: { full_text: 'This organic tweet mentions Ad and Promoted!' }
                        }
                      }
                    }
                  }
                },
                {
                  entryId: 'promoted-tweet-2001',
                  content: {
                    entryType: 'TimelineTimelineItem',
                    itemContent: {
                      itemType: 'TimelineTweet',
                      promotedMetadata: { impressionId: 'imp-1' },
                      tweet_results: {
                        result: { legacy: { full_text: 'Buy widgets now' } }
                      }
                    }
                  }
                },
                {
                  entryId: 'tweet-2002',
                  content: {
                    entryType: 'TimelineTimelineItem',
                    itemContent: {
                      itemType: 'TimelineTweet',
                      promotedMetadata: { impressionId: 'imp-2' },
                      tweet_results: {
                        result: { legacy: { full_text: 'Unlabeled entryId ad' } }
                      }
                    }
                  }
                },
                {
                  entryId: 'cursor-bottom-999',
                  content: {
                    entryType: 'TimelineTimelineCursor',
                    cursorType: 'Bottom',
                    value: 'DAABCgAB...'
                  }
                }
              ]
            }
          ]
        }
      }
    }
  };

  const result = pruner.pruneJsonData(payload, {
    enabled: true,
    pruneApiResponses: true,
    blockTimelineAds: true
  });

  assert.equal(result.removed, 2);
  const entries = result.data.data.home.home_timeline_urt.instructions[0].entries;
  assert.deepEqual(
    entries.map((e) => e.entryId),
    ['tweet-1001', 'cursor-bottom-999']
  );
});

test('prunes injected reply ads from conversation modules and TimelineAddToModule without losing real replies', () => {
  const payload = {
    data: {
      threaded_conversation_with_injections_v2: {
        instructions: [
          {
            type: 'TimelineAddEntries',
            entries: [
              {
                entryId: 'conversationthread-1',
                content: {
                  entryType: 'TimelineTimelineModule',
                  items: [
                    {
                      entryId: 'conversationthread-1-tweet-10',
                      item: {
                        itemContent: {
                          itemType: 'TimelineTweet',
                          tweet_results: { result: { legacy: { full_text: 'Great point!' } } }
                        }
                      }
                    },
                    {
                      entryId: 'conversationthread-1-promoted-tweet-99',
                      item: {
                        itemContent: {
                          itemType: 'TimelineTweet',
                          promotedMetadata: { impressionId: 'reply-ad-1' },
                          tweet_results: { result: { legacy: { full_text: 'Sponsored reply' } } }
                        }
                      }
                    }
                  ]
                }
              }
            ]
          },
          {
            type: 'TimelineAddToModule',
            moduleEntryId: 'conversationthread-1',
            moduleItems: [
              {
                entryId: 'conversationthread-1-tweet-11',
                item: {
                  itemContent: {
                    itemType: 'TimelineTweet',
                    tweet_results: { result: { legacy: { full_text: 'Another reply' } } }
                  }
                }
              },
              {
                entryId: 'conversationthread-1-item-ad',
                item: {
                  itemContent: {
                    itemType: 'TimelineTweet',
                    adMetadata: { id: 'ad-42' }
                  }
                }
              }
            ]
          }
        ]
      }
    }
  };

  const result = pruner.pruneJsonData(payload, {
    enabled: true,
    pruneApiResponses: true,
    blockTimelineAds: true
  });

  assert.equal(result.removed, 2);
  const instrs = result.data.data.threaded_conversation_with_injections_v2.instructions;
  assert.deepEqual(
    instrs[0].entries[0].content.items.map((i) => i.entryId),
    ['conversationthread-1-tweet-10']
  );
  assert.deepEqual(
    instrs[1].moduleItems.map((i) => i.entryId),
    ['conversationthread-1-tweet-11']
  );
});

test('drops an entire module when all items in it are promoted, and respects category toggles', () => {
  const makePayload = () => ({
    data: {
      explore: {
        instructions: [
          {
            type: 'TimelineAddEntries',
            entries: [
              {
                entryId: 'who-to-follow-1',
                content: {
                  items: [
                    {
                      entryId: 'who-to-follow-user-1',
                      item: {
                        itemContent: {
                          itemType: 'TimelineUser',
                          promotedMetadata: { impressionId: 'u1' }
                        }
                      }
                    }
                  ]
                }
              },
              {
                entryId: 'promoted-trend-1',
                content: {
                  itemContent: {
                    itemType: 'TimelineTrend',
                    promotedMetadata: { impressionId: 't1' }
                  }
                }
              }
            ]
          }
        ]
      }
    }
  });

  // With both sidebar and account blocking enabled
  const allBlocked = pruner.pruneJsonData(makePayload(), {
    enabled: true,
    pruneApiResponses: true,
    blockSidebarAds: true,
    blockPromotedAccounts: true
  });
  assert.equal(allBlocked.removed, 2);
  assert.equal(allBlocked.data.data.explore.instructions[0].entries.length, 0);

  // With promoted accounts disabled, keep Who to Follow but remove promoted trend
  const keepAccounts = pruner.pruneJsonData(makePayload(), {
    enabled: true,
    pruneApiResponses: true,
    blockSidebarAds: true,
    blockPromotedAccounts: false
  });
  assert.equal(keepAccounts.removed, 1);
  assert.deepEqual(
    keepAccounts.data.data.explore.instructions[0].entries.map((e) => e.entryId),
    ['who-to-follow-1']
  );
});

test('prunes REST trends and recommendations arrays', () => {
  const trendsPayload = [
    {
      trends: [
        { name: '#OrganicTrend', promoted_content: null },
        { name: '#SponsoredTrend', promoted_content: { id: 'p1' } }
      ]
    }
  ];
  const trendsRes = pruner.pruneJsonData(trendsPayload, {
    enabled: true,
    pruneApiResponses: true,
    blockSidebarAds: true
  });
  assert.equal(trendsRes.removed, 1);
  assert.deepEqual(
    trendsRes.data[0].trends.map((t) => t.name),
    ['#OrganicTrend']
  );

  const recsPayload = [
    { user_id: '1', promoted_content: null },
    { user_id: '2', promoted_content: { impression_id: 'rec1' } }
  ];
  const recsRes = pruner.pruneJsonData(recsPayload, {
    enabled: true,
    pruneApiResponses: true,
    blockPromotedAccounts: true
  });
  assert.equal(recsRes.removed, 1);
  assert.deepEqual(
    recsRes.data.map((u) => u.user_id),
    ['1']
  );
});

test('respects master enabled and pruneApiResponses toggles and handles malformed JSON safely', () => {
  const raw = JSON.stringify({
    instructions: [
      {
        entries: [{ entryId: 'promoted-tweet-1', content: { itemContent: { promotedMetadata: {} } } }]
      }
    ]
  });

  const disabled = pruner.pruneJsonText(raw, { enabled: false, pruneApiResponses: true });
  assert.equal(disabled.removed, 0);
  assert.equal(disabled.text, raw);

  const apiOff = pruner.pruneJsonText(raw, { enabled: true, pruneApiResponses: false });
  assert.equal(apiOff.removed, 0);

  const badJson = pruner.pruneJsonText('{promotedMetadata: broken json', { enabled: true });
  assert.equal(badJson.removed, 0);
  assert.equal(badJson.text, '{promotedMetadata: broken json');
});
