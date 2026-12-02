//! A tool's own suggestions: what it still has waiting for the writer, and taking one back.
//! A tool is known by the name its client gives, so every agent of one tool, such as two
//! Claude Code sessions, sees and manages the same list. That is what keeps two of them from
//! suggesting the same change twice.

use serde_json::{json, Value};

use super::{direct, Tool};
use crate::engine::Engine;
use crate::error::AppResult;
use crate::mcp::suggest::{required, waiting_from, withdraw};
use crate::mcp::text::cut;

/// Lines of a listing, so a long list stays readable.
const MAX_LISTED: usize = 200;

pub fn tools() -> Vec<Tool> {
    vec![
        direct(
            "list_my_suggestions",
            "List the suggestions this tool still has waiting for the writer under Outside suggestions, oldest first, with their ids. Check it before suggesting changes, so you do not suggest one again, and when several agents of this tool work on the same project. Needs LoreCraft to be open with this project.",
            json!({ "type": "object", "properties": {} }),
            list_my_suggestions,
        ),
        direct(
            "withdraw_suggestion",
            "Take back one of this tool's suggestions while it still waits for the writer, by the id a propose_ tool or list_my_suggestions gave. To change a suggestion, withdraw it and suggest again. Suggestions from other tools, and ones the writer has dealt with, cannot be withdrawn. Needs LoreCraft to be open with this project.",
            json!({ "type": "object", "properties": {
                "id": { "type": "string", "description": "The suggestion's id." },
            }, "required": ["id"] }),
            withdraw_suggestion,
        ),
    ]
}

fn list_my_suggestions(engine: &Engine, client: &str, _args: &Value) -> AppResult<String> {
    let rows = engine.read(|c| waiting_from(c, client))?;
    if rows.is_empty() {
        return Ok("This tool has no suggestions waiting for the writer.".to_string());
    }
    let mut out = match rows.len() {
        1 => "1 suggestion from this tool is waiting for the writer:\n".to_string(),
        n => format!("{n} suggestions from this tool are waiting for the writer:\n"),
    };
    for row in rows.iter().take(MAX_LISTED) {
        let kind = row["kind"].as_str().unwrap_or("");
        let title = cut(row["title"].as_str().unwrap_or(""), 120);
        let id = row["id"].as_str().unwrap_or("");
        let when = row["createdAt"].as_str().unwrap_or("");
        out.push_str(&format!("- {id}: {} \"{title}\", made {when}\n", kind_words(kind)));
    }
    if rows.len() > MAX_LISTED {
        out.push_str(&format!("…and {} more.\n", rows.len() - MAX_LISTED));
    }
    Ok(out)
}

fn withdraw_suggestion(engine: &Engine, client: &str, args: &Value) -> AppResult<String> {
    let id = required(args, "id")?.trim();
    withdraw(engine, client, id)?;
    Ok(format!("Withdrew suggestion {id}. It is no longer waiting for the writer."))
}

/// A suggestion's kind in words. An unknown kind shows as it is stored.
fn kind_words(kind: &str) -> String {
    let words = match kind {
        "edit" | "rewrite" | "insert" => "a text change to",
        "newPage" => "a new page",
        "newScene" => "a new scene",
        "newChapter" => "a new chapter",
        "pageRename" => "a rename of",
        "pageUpdate" => "new details for",
        "infoboxFields" => "infobox fields for",
        "categoryRename" => "a category rename,",
        "sceneDetails" => "scene details for",
        _ => return format!("a change ({kind}) to"),
    };
    words.to_string()
}

#[cfg(test)]
mod tests {
    use serde_json::json;

    use crate::engine::Engine;
    use crate::mcp::config::{PERMISSION_EDIT, PERMISSION_SUGGEST};
    use crate::mcp::suggest::{call, call_as, list, STATUS_PENDING};
    use crate::mcp::write::Waits;
    use crate::rpc::call as rpc;

    fn project() -> (std::sync::Arc<Engine>, crate::engine::TestDir) {
        let (engine, _host, dir) = Engine::for_test();
        rpc(&engine, "project.new", json!({}));
        rpc(&engine, "pages.create", json!({ "title": "Aria", "pageType": "character", "status": "draft" }));
        (engine, dir)
    }

    fn waiting(engine: &Engine) -> usize {
        engine.read(|c| list(c, STATUS_PENDING)).unwrap().len()
    }

    fn quick() -> Waits {
        Waits { claim: std::time::Duration::from_millis(50), apply: std::time::Duration::from_millis(50), poll: std::time::Duration::from_millis(10) }
    }

    #[test]
    fn the_same_change_from_two_tools_waits_only_once() {
        let (engine, _dir) = project();
        let first = call(&engine, "Claude Code", "rename_page", &json!({ "title": "Aria", "new_title": "Aria Vale", "reason": "Fuller name." }), false).unwrap();
        assert!(first.contains("Suggested renaming"), "{first}");
        // Another tool, with its own reason, suggests the very same change.
        let second = call(&engine, "OpenCode", "rename_page", &json!({ "title": "Aria", "new_title": "Aria Vale", "reason": "Matches the books." }), false).unwrap();
        assert!(second.contains("already waiting for the writer"), "{second}");
        assert_eq!(waiting(&engine), 1);
    }

    #[test]
    fn two_renames_of_one_page_cannot_both_wait() {
        let (engine, _dir) = project();
        call(&engine, "Claude Code", "rename_page", &json!({ "title": "Aria", "new_title": "Aria Vale" }), false).unwrap();
        let clash = call(&engine, "Claude Code", "rename_page", &json!({ "title": "Aria", "new_title": "Lady Aria" }), false).unwrap_err();
        assert_eq!(clash.code, "ALREADY_WAITING");
        assert!(clash.message.contains("withdraw_suggestion"), "{}", clash.message);
        assert_eq!(waiting(&engine), 1);
    }

    #[test]
    fn two_new_pages_with_one_title_cannot_both_wait() {
        let (engine, _dir) = project();
        call(&engine, "a", "propose_new_page", &json!({ "title": "The Gate", "body": "Old." }), false).unwrap();
        let clash = call(&engine, "b", "propose_new_page", &json!({ "title": "the  gate", "body": "Different." }), false).unwrap_err();
        assert_eq!(clash.code, "ALREADY_WAITING");
        assert_eq!(waiting(&engine), 1);
    }

    #[test]
    fn a_tool_lists_and_withdraws_only_its_own_waiting_suggestions() {
        let (engine, _dir) = project();
        call(&engine, "Claude Code", "propose_new_page", &json!({ "title": "The Gate", "body": "Old." }), false).unwrap();
        call(&engine, "OpenCode", "propose_new_page", &json!({ "title": "The Well", "body": "Deep." }), false).unwrap();
        let rows = engine.read(|c| list(c, STATUS_PENDING)).unwrap();
        let mine = rows.iter().find(|r| r["client"] == "Claude Code").unwrap()["id"].as_str().unwrap().to_string();
        let theirs = rows.iter().find(|r| r["client"] == "OpenCode").unwrap()["id"].as_str().unwrap().to_string();

        let listed = call(&engine, "Claude Code", "list_my_suggestions", &json!({}), false).unwrap();
        assert!(listed.contains(&mine) && listed.contains("The Gate"), "{listed}");
        assert!(!listed.contains("The Well"), "{listed}");

        let refused = call(&engine, "Claude Code", "withdraw_suggestion", &json!({ "id": theirs }), false).unwrap_err();
        assert_eq!(refused.code, "NOT_YOURS");
        let done = call(&engine, "Claude Code", "withdraw_suggestion", &json!({ "id": mine }), false).unwrap();
        assert!(done.contains("Withdrew"), "{done}");
        assert_eq!(waiting(&engine), 1);
        let again = call(&engine, "Claude Code", "withdraw_suggestion", &json!({ "id": mine }), false).unwrap_err();
        assert_eq!(again.code, "NOT_WAITING");
        let empty = call(&engine, "Claude Code", "list_my_suggestions", &json!({}), false).unwrap();
        assert!(empty.starts_with("This tool has no suggestions"), "{empty}");
        // Withdrawn, the title is free for a new suggestion.
        call(&engine, "Claude Code", "propose_new_page", &json!({ "title": "The Gate", "body": "Newer." }), false).unwrap();
    }

    #[test]
    fn a_new_page_can_be_suggested_with_a_status() {
        let (engine, _dir) = project();
        let said = call(&engine, "a", "propose_new_page", &json!({ "title": "The Gate", "body": "Old.", "status": "canon" }), false).unwrap();
        assert!(said.contains("starts as canon"), "{said}");
        let rows = engine.read(|c| list(c, STATUS_PENDING)).unwrap();
        assert_eq!(rows[0]["payload"]["status"], "canon");
        let plain = call(&engine, "a", "propose_new_page", &json!({ "title": "The Well", "body": "Deep." }), false).unwrap();
        assert!(plain.contains("starts as a draft"), "{plain}");
        let bad = call(&engine, "a", "propose_new_page", &json!({ "title": "The Hill", "body": "Up.", "status": "final" }), false).unwrap_err();
        assert_eq!(bad.code, "INVALID");
    }

    #[test]
    fn a_category_rename_is_suggested_and_then_made_on_every_page() {
        let (engine, _dir) = project();
        rpc(&engine, "pages.create", json!({ "title": "Bren", "pageType": "character", "categories": ["People", "Smiths"] }));
        rpc(&engine, "pages.create", json!({ "title": "Cass", "pageType": "character", "categories": ["People"] }));
        let missing = call(&engine, "a", "rename_category", &json!({ "category": "Nobody", "new_name": "X" }), false).unwrap_err();
        assert_eq!(missing.code, "NOT_FOUND");
        let said = call(&engine, "a", "rename_category", &json!({ "category": "People", "new_name": "Smiths" }), false).unwrap();
        assert!(said.contains("on 2 pages, joining the existing category"), "{said}");
        let clash = call(&engine, "b", "rename_category", &json!({ "category": "People", "new_name": "Folk" }), false).unwrap_err();
        assert_eq!(clash.code, "ALREADY_WAITING");

        // What the app does on Accept, and what Undo does with what it returned.
        let done = rpc(&engine, "pages.renameCategory", json!({ "from": "People", "to": "Smiths" }));
        let changed = done["pages"].as_array().unwrap();
        assert_eq!(changed.len(), 2);
        assert_eq!(changed.iter().filter(|p| p["hadTo"] == true).count(), 1);
        let categories = rpc(&engine, "pages.categories", json!({}));
        assert_eq!(categories, json!([{ "name": "Smiths", "count": 2 }]));
        let fresh: Vec<String> = changed.iter().filter(|p| p["hadTo"] == false).map(|p| p["id"].as_str().unwrap().to_string()).collect();
        rpc(&engine, "pages.renameCategory", json!({ "from": "Smiths", "to": "People", "pageIds": fresh }));
        let back = rpc(&engine, "pages.categories", json!({}));
        assert_eq!(back, json!([{ "name": "People", "count": 1 }, { "name": "Smiths", "count": 1 }]));
    }

    #[test]
    fn at_the_edit_level_a_change_already_waiting_is_reported_not_repeated() {
        let (engine, _dir) = project();
        call_as(&engine, "a", "rename_page", &json!({ "title": "Aria", "new_title": "Aria Vale" }), false, PERMISSION_SUGGEST, quick()).unwrap();
        let said = call_as(&engine, "b", "rename_page", &json!({ "title": "Aria", "new_title": "Aria Vale" }), false, PERMISSION_EDIT, quick()).unwrap();
        assert!(said.contains("already waiting for the writer"), "{said}");
        assert_eq!(waiting(&engine), 1);
    }
}
