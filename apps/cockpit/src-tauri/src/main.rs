#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

fn main() {
    tony_the_cat_desktop::heap::keep_small();
    tony_the_cat_desktop::graphics::apply_at_startup();
    tony_the_cat_desktop::run();
}
