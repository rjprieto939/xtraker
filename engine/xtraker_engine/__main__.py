import multiprocessing

from xtraker_engine.server import main

if __name__ == "__main__":
    multiprocessing.freeze_support()
    main()
