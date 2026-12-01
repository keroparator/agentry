#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

fn main() {
    let args: Vec<String> = std::env::args().skip(1).collect();
    if args.first().map(String::as_str) == Some("hook") {
        agentry_lib::hook_client(&args[1..]);
        return;
    }
    agentry_lib::run()
}
